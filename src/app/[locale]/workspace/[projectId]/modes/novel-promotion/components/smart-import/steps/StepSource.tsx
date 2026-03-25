'use client'

import { useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { countWords } from '@/lib/word-count'
import type { EpisodeMarkerResult } from '@/lib/episode-marker-detector'
import { AppIcon } from '@/components/ui/icons'

interface StepSourceProps {
  onManualCreate: () => void
  rawContent: string
  onRawContentChange: (content: string) => void
  onAnalyze: () => void
  error: string | null
  showMarkerConfirm: boolean
  markerResult: EpisodeMarkerResult | null
  onCloseMarkerConfirm: () => void
  onUseMarkerSplit: () => void
  onUseAiSplit: () => void
}

export default function StepSource({
  onManualCreate,
  rawContent,
  onRawContentChange,
  onAnalyze,
  error,
  showMarkerConfirm,
  markerResult,
  onCloseMarkerConfirm,
  onUseMarkerSplit,
  onUseAiSplit,
}: StepSourceProps) {
  const t = useTranslations('smartImport')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [isProcessing, setIsProcessing] = useState(false)

  const handleFileUpload = async (file: File) => {
    setUploadError(null)
    setIsProcessing(true)

    try {
      // 检查文件大小
      if (file.size > 10 * 1024 * 1024) {
        setUploadError('文件大小不能超过 10MB')
        setIsProcessing(false)
        return
      }

      // 检查文件类型
      if (!file.name.endsWith('.txt') && !file.name.endsWith('.docx')) {
        setUploadError('只支持 .txt 和 .docx 格式的文件')
        setIsProcessing(false)
        return
      }

      // 解析文件内容
      let content: string
      if (file.name.endsWith('.txt')) {
        content = await file.text()
      } else if (file.name.endsWith('.docx')) {
        // 使用 mammoth 库解析 .docx 文件
        const mammoth = await import('mammoth')
        const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })
        content = result.value
      } else {
        setUploadError('不支持的文件格式')
        setIsProcessing(false)
        return
      }

      // 解析章节
      const parsedContent = parseNovelChapters(content)
      onRawContentChange(parsedContent)
    } catch (error) {
      setUploadError('文件解析失败，请检查文件格式')
      console.error('文件解析错误:', error)
    } finally {
      setIsProcessing(false)
    }
  }

  const parseNovelChapters = (content: string): string => {
    // 简单的章节解析逻辑
    // 匹配常见的章节格式，如 "第一章", "第1章", "Chapter 1" 等
    const chapterPatterns = [
      /第[一二三四五六七八九十百千]+章/g,
      /第\d+章/g,
      /Chapter \d+/gi,
      /CH\d+/gi
    ]

    let parsedContent = content
    chapterPatterns.forEach(pattern => {
      parsedContent = parsedContent.replace(pattern, match => `\n\n${match}\n\n`)
    })

    return parsedContent
  }

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsDragging(true)
  }

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsDragging(false)
  }

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsDragging(false)

    const files = e.dataTransfer.files
    if (files.length > 0) {
      handleFileUpload(files[0])
    }
  }

  const handleClickUpload = () => {
    fileInputRef.current?.click()
  }

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (files && files.length > 0) {
      handleFileUpload(files[0])
    }
  }

  return (
    <div className="min-h-[calc(100vh-200px)] flex items-center justify-center p-8">
      {showMarkerConfirm && markerResult && (
        <div className="fixed inset-0 glass-overlay flex items-center justify-center z-50" onClick={onCloseMarkerConfirm}>
          <div className="glass-surface-modal p-6 w-full max-w-lg animate-in fade-in zoom-in-95 duration-200" onClick={e => e.stopPropagation()}>
            <div className="text-center mb-6">
              <div className="w-14 h-14 bg-[var(--glass-tone-info-bg)] rounded-full flex items-center justify-center mx-auto mb-4">
                <AppIcon name="fileText" className="w-7 h-7 text-[var(--glass-tone-info-fg)]" />
              </div>
              <h3 className="text-xl font-bold text-[var(--glass-text-primary)] mb-2">{t('markerDetected.title')}</h3>
              <p className="text-[var(--glass-text-secondary)]">
                {t('markerDetected.description', {
                  count: markerResult.matches.length,
                  type: t(`markerDetected.markerTypes.${markerResult.markerTypeKey}` as 'numbered' | 'chapter' | 'custom'),
                })}
              </p>
            </div>

            <div className="mb-6">
              <p className="text-sm font-medium text-[var(--glass-text-tertiary)] mb-3">{t('markerDetected.preview')}</p>
              <div className="bg-[var(--glass-bg-muted)] rounded-xl p-4 max-h-64 overflow-y-auto space-y-2">
                {markerResult.previewSplits.map((split, idx) => (
                  <div key={idx} className="flex items-start gap-3 text-sm">
                    <span className="flex-shrink-0 w-16 font-medium text-[var(--glass-tone-info-fg)]">
                      {t('episode', { num: split.number })}
                    </span>
                    <span className="text-[var(--glass-text-secondary)] truncate flex-1">
                      {split.preview || split.title}
                    </span>
                    <span className="flex-shrink-0 text-[var(--glass-text-tertiary)] text-xs">
                      ~{split.wordCount.toLocaleString()}{t('upload.words')}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 mb-4">
              <button
                onClick={onUseMarkerSplit}
                className="glass-btn-base glass-btn-primary py-4 px-3 rounded-xl font-bold transition-all flex flex-col items-center gap-1"
              >
                <span>{t('markerDetected.useMarker')}</span>
                <span className="text-xs font-normal opacity-80">{t('markerDetected.useMarkerDesc')}</span>
              </button>
              <button
                onClick={onUseAiSplit}
                className="py-4 bg-[var(--glass-bg-surface)] border-2 border-[var(--glass-stroke-base)] text-[var(--glass-text-secondary)] rounded-xl font-bold hover:border-[var(--glass-stroke-focus)] hover:bg-[var(--glass-tone-info-bg)] transition-all flex flex-col items-center gap-1"
              >
                <span>{t('markerDetected.useAI')}</span>
                <span className="text-xs font-normal text-[var(--glass-text-tertiary)]">{t('markerDetected.useAIDesc')}</span>
              </button>
            </div>

            <button
              onClick={onCloseMarkerConfirm}
              className="w-full py-2.5 text-[var(--glass-text-tertiary)] hover:text-[var(--glass-text-secondary)] font-medium transition-colors"
            >
              {t('markerDetected.cancel')}
            </button>
          </div>
        </div>
      )}

      <div className="max-w-5xl w-full">
        <div className="text-center mb-12 relative">
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-[var(--glass-bg-surface)]/80 rounded-full blur-3xl -z-10"></div>
          <div className="inline-block relative">
            <h1 className="text-5xl md:text-6xl font-extrabold mb-6 tracking-tight">
              <span className="text-[var(--glass-tone-info-fg)]">
                {t('title')}
              </span>
            </h1>
          </div>
          <p className="text-[var(--glass-text-tertiary)] text-xl font-medium max-w-2xl mx-auto leading-relaxed">
            {t('subtitle')}
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-8 items-stretch">
          <button
            onClick={onManualCreate}
            className="group bg-[var(--glass-bg-surface)] border-2 border-[var(--glass-stroke-base)] hover:border-[var(--glass-stroke-focus)] rounded-2xl p-8 text-left transition-all duration-200 hover:shadow-xl cursor-pointer flex flex-col justify-center"
          >
            <div className="w-16 h-16 bg-[var(--glass-bg-muted)] rounded-2xl flex items-center justify-center mb-6 group-hover:bg-[var(--glass-tone-info-bg)] transition-colors duration-200">
              <AppIcon name="edit" className="w-8 h-8 text-[var(--glass-text-secondary)] group-hover:text-[var(--glass-tone-info-fg)] transition-colors duration-200" />
            </div>
            <h3 className="text-2xl font-bold mb-3 text-[var(--glass-text-primary)]">{t('manualCreate.title')}</h3>
            <p className="text-[var(--glass-text-tertiary)] mb-6 leading-relaxed">{t('manualCreate.description')}</p>
            <div className="flex items-center text-[var(--glass-tone-info-fg)] font-bold">
              <span>{t('manualCreate.button')}</span>
              <AppIcon name="chevronRight" className="w-5 h-5 ml-2 group-hover:translate-x-1 transition-transform duration-200" />
            </div>
          </button>

          <div className="relative rounded-2xl border-2 border-[var(--glass-stroke-base)] bg-[var(--glass-bg-surface)] p-6 flex flex-col">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 bg-[var(--glass-tone-info-bg)] rounded-xl flex items-center justify-center">
                <AppIcon name="bolt" className="w-6 h-6 text-[var(--glass-tone-info-fg)]" />
              </div>
              <div>
                <h3 className="text-xl font-bold text-[var(--glass-text-primary)]">{t('smartImport.title')}</h3>
                <p className="text-sm text-[var(--glass-text-tertiary)]">{t('smartImport.description')}</p>
              </div>
            </div>

            <div className="flex-grow flex flex-col">
              {/* 文件上传区域 */}
              <div
                className={`mb-4 border-2 border-dashed rounded-xl p-6 text-center transition-all ${isDragging ? 'border-[var(--glass-tone-info-fg)] bg-[var(--glass-tone-info-bg)]/10' : 'border-[var(--glass-stroke-base)] bg-[var(--glass-bg-muted)] hover:border-[var(--glass-stroke-focus)]'}`}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={handleClickUpload}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.docx"
                  onChange={handleFileInputChange}
                  className="hidden"
                />
                <AppIcon name="upload" className="w-12 h-12 text-[var(--glass-text-tertiary)] mb-3" />
                <h4 className="text-lg font-medium text-[var(--glass-text-primary)] mb-2">{t('upload.title') || '上传小说原文'}</h4>
                <p className="text-sm text-[var(--glass-text-tertiary)] mb-3">{t('upload.uploadDescription') || '拖拽文件到此处或点击上传'}</p>
                <p className="text-xs text-[var(--glass-text-tertiary)]">{t('upload.uploadFormat') || '支持 .txt, .docx 格式，建议文件大小不超过 10MB'}</p>
              </div>

              <textarea
                value={rawContent}
                onChange={(e) => onRawContentChange(e.target.value)}
                className="flex-grow w-full bg-[var(--glass-bg-muted)] border-2 border-[var(--glass-stroke-base)] rounded-xl p-4 text-sm text-[var(--glass-text-primary)] placeholder:text-[var(--glass-text-tertiary)] focus:bg-[var(--glass-bg-surface)] focus:border-[var(--glass-stroke-focus)] focus:ring-4 focus:ring-[var(--glass-tone-info-fg)]/10 outline-none transition-all resize-none leading-relaxed min-h-[180px]"
                placeholder={t('upload.placeholder')}
              />

              <div className="mt-4 flex items-center justify-between gap-6">
                <span className="text-sm text-[var(--glass-text-tertiary)] whitespace-nowrap">
                  {countWords(rawContent).toLocaleString()} {t('upload.words')} / 30,000
                </span>
                <button
                  onClick={onAnalyze}
                  disabled={!rawContent.trim() || rawContent.length < 100 || isProcessing}
                  className="glass-btn-base glass-btn-primary px-5 py-2 rounded-xl font-bold active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 whitespace-nowrap"
                >
                  {isProcessing ? (
                    <>
                      <span className="animate-spin mr-2">⟳</span>
                      <span>处理中...</span>
                    </>
                  ) : (
                    <>
                      <span>{t('upload.startAnalysis')}</span>
                      <AppIcon name="arrowRightWide" className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </div>

            {(error || uploadError) && (
              <div className="mt-4 p-3 bg-[var(--glass-tone-danger-bg)] border border-[var(--glass-stroke-danger)] rounded-lg text-[var(--glass-tone-danger-fg)] text-sm">
                {error || uploadError}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
