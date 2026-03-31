'use client'
import { logInfo as _ulogInfo, logError as _ulogError } from '@/lib/logging/core'
import { useTranslations } from 'next-intl'

import { useCallback, useState, useRef, useEffect } from 'react'
import {
  useCreateProjectStoryboardGroup,
  useDeleteProjectStoryboardGroup,
  useMoveProjectStoryboardGroup,
  useRegenerateProjectStoryboardText,
} from '@/lib/query/hooks'
import { isAsyncTaskResponse, waitForTaskResult } from '@/lib/task/client'
import { getErrorMessage, isAbortError } from './panel-operations-shared'

interface UseStoryboardGroupActionsProps {
  projectId: string
  episodeId: string
  onRefresh: () => Promise<void> | void
}

export function useStoryboardGroupActions({
  projectId,
  episodeId,
  onRefresh,
}: UseStoryboardGroupActionsProps) {
  const t = useTranslations('storyboard')
  // 管理所有正在运行的任务的取消控制器
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());

  // 防重复提交用 ref（彻底解决 useCallback 依赖警告）
  const submittingRef = useRef<Set<string>>(new Set());
  const [submittingStoryboardTextIds, setSubmittingStoryboardTextIds] = useState<Set<string>>(new Set())
  const [addingStoryboardGroup, setAddingStoryboardGroup] = useState(false)
  const [movingClipId, setMovingClipId] = useState<string | null>(null)

  const deleteStoryboardMutation = useDeleteProjectStoryboardGroup(projectId)
  const regenerateStoryboardTextMutation = useRegenerateProjectStoryboardText(projectId)
  const addStoryboardGroupMutation = useCreateProjectStoryboardGroup(projectId)
  const moveStoryboardGroupMutation = useMoveProjectStoryboardGroup(projectId)

  const cancelAllTasks = useCallback(() => {
    abortControllersRef.current.forEach((ctrl) => {
      ctrl.abort();
    });
    abortControllersRef.current.clear();
    submittingRef.current.clear();
    setSubmittingStoryboardTextIds(() => new Set());
  }, []);

  // ===================== 【关键】组件卸载自动取消所有 =====================
  useEffect(() => {
    return () => {
      cancelAllTasks();
    };
  }, [cancelAllTasks]);

  const deleteStoryboard = useCallback(async (storyboardId: string, panelCount: number) => {
    if (!confirm(t('confirm.deleteGroup', { count: panelCount }))) {
      return
    }
    try {
      await deleteStoryboardMutation.mutateAsync({ storyboardId })
      await onRefresh()
    } catch (error: unknown) {
      _ulogError('删除分镜组失败:', error)
      alert(
        t('messages.deleteGroupFailed', {
          error: getErrorMessage(error, t('common.unknownError')),
        }),
      )
    }
  }, [deleteStoryboardMutation, onRefresh, t])

  const regenerateStoryboardText = useCallback(async (storyboardId: string) => {
    // 1. 防重复点击
    if (submittingRef.current.has(storyboardId)) return;

    // 2. 创建取消控制器
    const abortController = new AbortController();
    abortControllersRef.current.set(storyboardId, abortController);

    // 3. 上锁
    submittingRef.current.add(storyboardId);
    setSubmittingStoryboardTextIds((prev) => new Set(prev).add(storyboardId));

    try {
      const taskData = await regenerateStoryboardTextMutation.mutateAsync({ storyboardId });
      if (!isAsyncTaskResponse(taskData)) {
        throw new Error('TASK_ID_MISSING');
      }

      // 4. 轮询 + 可取消 + 超时保护
      await waitForTaskResult(taskData.taskId, {
        intervalMs: 2000,
        timeoutMs: 60000, // 1分钟超时
        signal: abortController.signal,
      });

      _ulogInfo('[重新生成分镜] 任务完成');
      await onRefresh();
    } catch (error: unknown) {
      // 取消的错误不弹窗
      if (isAbortError(error)) {
        _ulogInfo('请求已取消');
        return;
      }

      _ulogError('重新生成分镜失败:', error);
      alert(
        t('messages.regenerateGroupFailed',
          { error: getErrorMessage(error, t('common.unknownError')) }
        )
      );
    } finally {
      // 5. 解锁
      submittingRef.current.delete(storyboardId);
      setSubmittingStoryboardTextIds((prev) => {
        const next = new Set(prev);
        next.delete(storyboardId);
        return next;
      });

      // 6. 清理控制器
      abortControllersRef.current.delete(storyboardId);
    }
  }, [
    onRefresh,
    regenerateStoryboardTextMutation,
    t,
  ]);

  const addStoryboardGroup = useCallback(async (insertIndex: number) => {
    if (addingStoryboardGroup) return
    setAddingStoryboardGroup(true)
    try {
      await addStoryboardGroupMutation.mutateAsync({ episodeId, insertIndex })
      await onRefresh()
    } catch (error: unknown) {
      _ulogError('添加分镜组失败:', error)
      alert(
        t('messages.addGroupFailed', {
          error: getErrorMessage(error, t('common.unknownError')),
        }),
      )
    } finally {
      setAddingStoryboardGroup(false)
    }
  }, [addingStoryboardGroup, addStoryboardGroupMutation, episodeId, onRefresh, t])

  const moveStoryboardGroup = useCallback(async (clipId: string, direction: 'up' | 'down') => {
    if (movingClipId) return
    setMovingClipId(clipId)
    try {
      await moveStoryboardGroupMutation.mutateAsync({ episodeId, clipId, direction })
      await onRefresh()
    } catch (error: unknown) {
      _ulogError('移动分镜组失败:', error)
      alert(
        t('messages.moveGroupFailed', {
          error: getErrorMessage(error, t('common.unknownError')),
        }),
      )
    } finally {
      setMovingClipId(null)
    }
  }, [episodeId, moveStoryboardGroupMutation, movingClipId, onRefresh, t])

  return {
    submittingStoryboardTextIds,
    addingStoryboardGroup,
    movingClipId,
    deleteStoryboard,
    regenerateStoryboardText,
    addStoryboardGroup,
    moveStoryboardGroup,
  }
}
