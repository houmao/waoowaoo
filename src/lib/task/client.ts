/*
 * @Description: 等待任务结果
 * @Date: 2026-03-27 09:56:10
 * @Version: 1.0.0
 */
import { resolveTaskErrorMessage } from './error-message'
import { apiFetch } from '@/lib/api-fetch'

type TaskStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'canceled'

type TaskSnapshot = {
  id: string
  status: TaskStatus
  progress?: number | null
  result?: Record<string, unknown> | null
  errorMessage?: string | null
}

type TaskSnapshotResponse = {
  success: boolean
  task?: TaskSnapshot | null
}

type WaitTaskOptions = {
  intervalMs?: number
  timeoutMs?: number
  onTaskUpdate?: (task: TaskSnapshot) => void
  signal?: AbortSignal; // 新增：取消信号
}

// 自定义错误类（上层可精准判断）
export class TaskTimeoutError extends Error {}
export class TaskAbortedError extends Error {}
export class TaskFailedError extends Error {}
export class TaskNotFoundError extends Error {}

function cancellableSleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new TaskAbortedError('Task polling aborted'));
      });
    });
}

export function isAsyncTaskResponse(data: unknown): data is { async: true; taskId: string } {
  if (!data || typeof data !== 'object') return false
  const payload = data as Record<string, unknown>
  return payload.async === true && typeof payload.taskId === 'string' && payload.taskId.length > 0
}

export async function waitForTaskResult(
  taskId: string,
  options: WaitTaskOptions = {}
) {
  const intervalMs = options.intervalMs ?? 1500;
  const timeoutMs = options.timeoutMs ?? 0;
  const onTaskUpdate = options.onTaskUpdate;
  const signal = options.signal;
  const startedAt = Date.now();

  while (true) {
    // 取消检查
    if (signal?.aborted) {
      throw new TaskAbortedError('Task polling aborted');
    }

    // 超时检查
    if (timeoutMs > 0 && Date.now() - startedAt > timeoutMs) {
      throw new TaskTimeoutError(`Task timeout: ${taskId}`);
    }

    try {
      const response = await apiFetch(`/api/tasks/${taskId}`, {
        method: 'GET',
        cache: 'no-store',
        signal: signal, // 让请求也支持取消
      });

      if (!response.ok) {
        const errorPayload = await response.json().catch(() => null);
        throw new Error(resolveTaskErrorMessage(errorPayload, `Task fetch failed: ${taskId}`));
      }

      const payload = (await response.json()) as TaskSnapshotResponse;
      const task = payload.task;

      if (!task) {
        throw new TaskNotFoundError(`Task not found: ${taskId}`);
      }

      if (task.errorMessage) {
        throw new Error(task.errorMessage);
      }

      onTaskUpdate?.(task);

      // 状态判断
      if (task.status === 'completed') {
        return task.result || { success: true };
      }

      if (task.status === 'failed' || task.status === 'canceled') {
        throw new TaskFailedError(resolveTaskErrorMessage(task, `Task ${task.status}`));
      }

      if (!['queued', 'processing'].includes(task.status)) {
        throw new Error(`Invalid task status: ${task.status}`);
      }

    } catch (err) {
      // 取消错误直接抛出
      if (err instanceof TaskAbortedError) throw err;

      // 请求失败不直接终止，重试
      console.warn(`Poll task failed, will retry: ${(err as Error).message}`);
    }

    await cancellableSleep(intervalMs, signal);
  }
}

export async function resolveTaskResponse<T = Record<string, unknown>>(response: Response, options?: WaitTaskOptions) {
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(resolveTaskErrorMessage(data, 'Request failed'))
  }
  if (isAsyncTaskResponse(data)) {
    return await waitForTaskResult(data.taskId, options) as T
  }
  return (data || {}) as T
}
