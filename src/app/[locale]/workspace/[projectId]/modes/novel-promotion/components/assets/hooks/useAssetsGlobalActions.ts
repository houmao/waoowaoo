'use client'

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { logInfo as _ulogInfo, logError as _ulogError } from '@/lib/logging/core'
import { resolveTaskPresentationState } from '@/lib/task/presentation'
import { useAnalyzeProjectGlobalAssets } from '@/lib/query/hooks'
import { useTaskTargetStateMap, type TaskTargetState } from '@/lib/query/hooks/useTaskTargetStateMap'
import { clearTaskTargetOverlay, upsertTaskTargetOverlay } from '@/lib/query/task-target-overlay'
import { waitForTaskResult } from '@/lib/task/client'
import { useQueryClient } from '@tanstack/react-query'

type ToastType = 'success' | 'warning' | 'error'

type ShowToast = (message: string, type?: ToastType, duration?: number) => void
type TranslateValues = Record<string, string | number | Date>
type Translate = (key: string, values?: TranslateValues) => string

interface UseAssetsGlobalActionsParams {
  projectId: string
  triggerGlobalAnalyze?: boolean
  onGlobalAnalyzeComplete?: () => void
  onRefresh: () => void | Promise<void>
  showToast: ShowToast
  t: Translate
}

const getErrorMessage = (error: unknown) => error instanceof Error ? error.message : String(error)

type GlobalAnalyzeTaskSnapshot = Pick<TaskTargetState, 'phase' | 'runningTaskId' | 'lastError'> | null

function isRunningPhase(phase: TaskTargetState['phase'] | null | undefined): boolean {
  return phase === 'queued' || phase === 'processing'
}

export function isGlobalAnalyzeTaskRunning(taskState: GlobalAnalyzeTaskSnapshot): boolean {
  return isRunningPhase(taskState?.phase)
}

export function resolveGlobalAnalyzeCompletion(
  previousRunningTaskId: string | null,
  taskState: GlobalAnalyzeTaskSnapshot,
) {
  const isRunning = isGlobalAnalyzeTaskRunning(taskState)
  if (isRunning) {
    return {
      status: 'running' as const,
      finishedTaskId: null,
      errorMessage: null,
    }
  }

  if (!previousRunningTaskId) {
    return {
      status: 'idle' as const,
      finishedTaskId: null,
      errorMessage: null,
    }
  }

  if (taskState?.phase === 'failed' || taskState?.lastError) {
    return {
      status: 'failed' as const,
      finishedTaskId: previousRunningTaskId,
      errorMessage: taskState?.lastError?.message ?? null,
    }
  }

  return {
    status: 'succeeded' as const,
    finishedTaskId: previousRunningTaskId,
    errorMessage: null,
  }
}

export function useAssetsGlobalActions({
  projectId,
  triggerGlobalAnalyze = false,
  onGlobalAnalyzeComplete,
  onRefresh,
  showToast,
  t,
}: UseAssetsGlobalActionsParams) {
  const queryClient = useQueryClient()
  const analyzeGlobalAssets = useAnalyzeProjectGlobalAssets(projectId)
  const hasTriggeredGlobalAnalyze = useRef(false)
  const lastRunningTaskIdRef = useRef<string | null>(null)
  const lastHandledTaskIdRef = useRef<string | null>(null)
  const isSubmittingRef = useRef(false)
  const globalAnalyzeTaskStateQuery = useTaskTargetStateMap(
    projectId,
    [{
      targetType: 'NovelPromotionProject',
      targetId: projectId,
      types: ['analyze_global'],
    }],
    {
      enabled: projectId.length > 0,
      staleTime: 2_000,
    },
  )
  const globalAnalyzeTaskState = globalAnalyzeTaskStateQuery.getState('NovelPromotionProject', projectId)
  const isGlobalAnalyzing = isGlobalAnalyzeTaskRunning(globalAnalyzeTaskState)

  const globalAnalyzingState = useMemo(() => {
    if (!isGlobalAnalyzing) return null
    return resolveTaskPresentationState({
      phase: globalAnalyzeTaskState?.phase ?? 'processing',
      intent: globalAnalyzeTaskState?.intent ?? 'analyze',
      resource: 'text',
      hasOutput: false,
    })
  }, [globalAnalyzeTaskState?.intent, globalAnalyzeTaskState?.phase, isGlobalAnalyzing])

  const handleGlobalAnalyze = useCallback(async () => {
    if (isGlobalAnalyzing || isSubmittingRef.current) return

    try {
      isSubmittingRef.current = true
      upsertTaskTargetOverlay(queryClient, {
        projectId,
        targetType: 'NovelPromotionProject',
        targetId: projectId,
        runningTaskType: 'analyze_global',
        intent: 'analyze',
      })
      showToast(t('toolbar.globalAnalyzing'), 'warning', 60000)

      const submission = await analyzeGlobalAssets.mutateAsync()
      lastRunningTaskIdRef.current = submission.taskId
    } catch (error: unknown) {
      clearTaskTargetOverlay(queryClient, {
        projectId,
        targetType: 'NovelPromotionProject',
        targetId: projectId,
      })
      _ulogError('Global analyze error:', error)
      showToast(`${t('toolbar.globalAnalyzeFailed')}: ${getErrorMessage(error)}`, 'error', 5000)
    } finally {
      isSubmittingRef.current = false
    }
  }, [analyzeGlobalAssets, isGlobalAnalyzing, projectId, queryClient, showToast, t])

  useEffect(() => {
    if (isGlobalAnalyzing && globalAnalyzeTaskState?.runningTaskId) {
      lastRunningTaskIdRef.current = globalAnalyzeTaskState.runningTaskId
    }
  }, [globalAnalyzeTaskState?.runningTaskId, isGlobalAnalyzing])

  useEffect(() => {
  // 1. 增加取消控制器（核心修复）
  const abortController = new AbortController()
  const signal = abortController.signal

  const completion = resolveGlobalAnalyzeCompletion(
    lastRunningTaskIdRef.current,
    globalAnalyzeTaskState
  )

  if (
    completion.status === 'running' ||
    completion.status === 'idle' ||
    !completion.finishedTaskId
  ) {
    return
  }

  if (lastHandledTaskIdRef.current === completion.finishedTaskId) {
    return
  }

  const taskId = completion.finishedTaskId
  lastHandledTaskIdRef.current = taskId
  lastRunningTaskIdRef.current = null

  void (async () => {
    if (completion.status === 'failed') {
      showToast(
        `${t('toolbar.globalAnalyzeFailed')}: ${completion.errorMessage || t('toolbar.globalAnalyzeFailed')}`,
        'error',
        5000
      )
      return
    }

    try {
      // 2. 传入 signal → 支持取消
      const result = await waitForTaskResult(taskId, {
        intervalMs: 100,
        timeoutMs: 2000,
        signal, // 关键
      }) as { stats?: { newCharacters?: number; newLocations?: number } }

      await onRefresh()

      showToast(
        t('toolbar.globalAnalyzeSuccess', {
          characters: result.stats?.newCharacters || 0,
          locations: result.stats?.newLocations || 0,
        }),
        'success',
        5000
      )
    } catch (error: unknown) {
      // 3. 被取消不报错
      if (signal.aborted) return

      _ulogError('Global analyze finalize error:', error)
      showToast(
        `${t('toolbar.globalAnalyzeFailed')}: ${getErrorMessage(error)}`,
        'error',
        5000
      )
    }
  })()

  // 4. 清理函数：组件卸载 / 依赖变化时取消轮询
  return () => {
    abortController.abort()
  }
}, [globalAnalyzeTaskState, onRefresh, showToast, t])

  useEffect(() => {
    if (!triggerGlobalAnalyze || hasTriggeredGlobalAnalyze.current || isGlobalAnalyzing) {
      return
    }

    hasTriggeredGlobalAnalyze.current = true
    _ulogInfo('[AssetsStage] 通过 props 触发全局分析')

    const timer = window.setTimeout(() => {
      void (async () => {
        await handleGlobalAnalyze()
        onGlobalAnalyzeComplete?.()
      })()
    }, 500)

    return () => window.clearTimeout(timer)
  }, [handleGlobalAnalyze, isGlobalAnalyzing, onGlobalAnalyzeComplete, triggerGlobalAnalyze])

  return {
    isGlobalAnalyzing,
    globalAnalyzingState,
    handleGlobalAnalyze,
  }
}
