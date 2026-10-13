import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Eye, ExternalLink, Lock, Pencil } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Link } from '@/lib/router'
import { toast } from 'sonner'

import { Markdown } from '@/components/markdown'
import { PageHeader } from '@/components/page'
import { Pill } from '@/components/status'
import { QueryState, SkeletonRows } from '@/components/states'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { fmtDateTime } from '@/lib/format'
import type { AdminGuide } from '@/lib/types'
import { cn } from '@/lib/utils'

const MAX = 50_000

/** Same fixed-set substitution as the backend (`{{ site_name }}` with optional spaces); unknown names stay as typed. */
function fill(text: string, values: Record<string, string>) {
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k: string) => (Object.hasOwn(values, k) ? values[k] : m))
}

/**
 * One panel for the Markdown: the source, or (toggle in its top-right corner) the page as /guide shows it, placeholders
 * filled. The textarea stays mounted while previewing, so the text, caret and undo history survive the round trip.
 */
function SourcePane({ id, text, onChange, placeholders, height, empty, describedBy }: {
  id: string
  text: string
  onChange: (text: string) => void
  placeholders: Record<string, string>
  /** Tailwind height classes, shared by the textarea and the preview so toggling does not move the page. */
  height: string
  /** Shown in the preview when the text is blank. */
  empty?: ReactNode
  describedBy?: string
}) {
  const [preview, setPreview] = useState(false)
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      {preview ? (
        <span id={`${id}-pv`} className="text-sm leading-none font-medium">
          預覽
        </span>
      ) : (
        <Label htmlFor={`${id}-src`}>Markdown</Label>
      )}
      <div className="relative min-w-0">
        <Textarea
          id={`${id}-src`}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          hidden={preview}
          maxLength={MAX}
          spellCheck={false}
          className={cn('resize-none pr-12 font-mono text-[13px] leading-relaxed field-sizing-fixed', height)}
          aria-describedby={describedBy}
        />
        {preview && (
          <div
            role="region"
            aria-labelledby={`${id}-pv`}
            tabIndex={0}
            className={cn('overflow-y-auto rounded-xl border bg-card px-4 py-5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:px-8 sm:py-7', height)}
            data-testid="guide-preview"
          >
            {/* the same padding as /guide; the first lines wrap around the toggle instead of running under it */}
            <span aria-hidden="true" className="float-right h-6 w-7 sm:h-3 sm:w-3" />
            {text.trim() || !empty ? <Markdown source={fill(text, placeholders)} /> : empty}
          </div>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="absolute top-2 right-2.5 shadow-xs"
              aria-label="預覽"
              aria-pressed={preview}
              onClick={() => setPreview((p) => !p)}
            >
              {preview ? <Pencil /> : <Eye />}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">{preview ? '編輯' : '預覽'}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}

function Editor({ data }: { data: AdminGuide }) {
  const id = useId()
  const qc = useQueryClient()
  const [text, setText] = useState(data.source)
  const [saved, setSaved] = useState(data.source)
  const dirty = text !== saved
  const m = useMutation({
    mutationFn: (source: string) => api.put<AdminGuide>('/api/admin/guide', { source }),
    onSuccess: (g) => {
      toast.success(g.is_default ? '已儲存（與預設內容相同，之後會跟著預設內容更新）' : '已儲存新成員指南')
      setText(g.source)
      setSaved(g.source)
      qc.setQueryData(['admin-guide'], g)
      void qc.invalidateQueries({ queryKey: ['guide'] })
    },
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        m.mutate(text)
      }}
      className="grid max-w-3xl gap-4"
    >
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        {data.is_default ? <Pill tone="muted">目前使用預設內容</Pill> : <span>最後更新：{fmtDateTime(data.updated_at)}（{data.updated_by}）</span>}
        {dirty && <Pill tone="warn">未儲存</Pill>}
      </div>
      <div className="grid gap-1.5">
        <SourcePane id={id} text={text} onChange={setText} placeholders={data.placeholders} height="h-[70vh] min-h-[28rem]" describedBy={`${id}-hint`} />
        <p id={`${id}-hint`} className="text-xs leading-relaxed text-muted-foreground">
          可用的替換字：
          {Object.entries(data.placeholders).map(([k, v]) => (
            <span key={k} className="mr-2 inline-block">
              <code className="font-mono">{`{{${k}}}`}</code> → {v}
            </span>
          ))}
          。<code className="font-mono">{'{{data_dirs}}'}</code> 依設定 <code className="font-mono">DATA_MOUNT_GLOB</code> 產生。以 <code className="font-mono">/</code> 開頭的連結為站內連結；不支援 HTML。
          <span className="num">{text.length.toLocaleString()} / {MAX.toLocaleString()} 字</span>
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={m.isPending || !dirty || !text.trim()}>
          {m.isPending ? '儲存中…' : '儲存'}
        </Button>
        <Button type="button" variant="outline" disabled={!dirty} onClick={() => setText(saved)}>
          放棄變更
        </Button>
        <Button type="button" variant="ghost" disabled={text === data.default} onClick={() => setText(data.default)}>
          還原為預設內容
        </Button>
        <Button asChild variant="link" className="ml-auto">
          <Link to="/guide">
            <ExternalLink /> 查看指南
          </Link>
        </Button>
      </div>
    </form>
  )
}

/** Members-only part: shown under the guide only to active lab accounts (Wi-Fi, door codes…). Empty = none. */
function MembersEditor({ data }: { data: AdminGuide }) {
  const id = useId()
  const qc = useQueryClient()
  const [text, setText] = useState(data.members_source)
  const [saved, setSaved] = useState(data.members_source)
  const dirty = text !== saved
  const m = useMutation({
    mutationFn: (source: string) => api.put<AdminGuide>('/api/admin/guide/members', { source }),
    onSuccess: (g) => {
      toast.success(g.members_source ? '已儲存成員專區' : '已清空成員專區')
      setText(g.members_source)
      setSaved(g.members_source)
      qc.setQueryData(['admin-guide'], g)
      void qc.invalidateQueries({ queryKey: ['guide'] })
    },
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        m.mutate(text)
      }}
      className="grid max-w-3xl gap-4 border-t pt-6"
      aria-labelledby={`${id}-title`}
    >
      <div className="grid gap-1">
        <h2 id={`${id}-title`} className="flex items-center gap-2 text-base font-semibold">
          <Lock className="size-4" aria-hidden="true" /> 僅限實驗室成員
          {dirty && <Pill tone="warn">未儲存</Pill>}
        </h2>
        <p className="text-sm text-muted-foreground">
          只有帳號啟用中的成員看得到，顯示在指南最下方；申請中、已停用或到期的人看不到。適合放 Wi-Fi 密碼、門禁等內部資訊。留空則不顯示。稽核紀錄只記字數，不記內容。
        </p>
      </div>
      <SourcePane
        id={id}
        text={text}
        onChange={setText}
        placeholders={data.placeholders}
        height="h-72"
        empty={<p className="text-sm text-muted-foreground">（空白：成員看不到這個區塊）</p>}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={m.isPending || !dirty}>
          {m.isPending ? '儲存中…' : '儲存成員專區'}
        </Button>
        <Button type="button" variant="outline" disabled={!dirty} onClick={() => setText(saved)}>
          放棄變更
        </Button>
      </div>
    </form>
  )
}

export default function AdminGuidePage() {
  const q = useQuery({ queryKey: ['admin-guide'], queryFn: () => api.get<AdminGuide>('/api/admin/guide') })
  return (
    <>
      <PageHeader title="編輯新成員指南" description="上半部所有已登入的人（含尚未開通的申請者）都看得到；內部資訊請放最下方的「僅限實驗室成員」。儲存會記錄在稽核紀錄。" />
      <QueryState query={q} skeleton={<SkeletonRows rows={10} />}>
        {(g) => (
          <div className="grid gap-8">
            <Editor data={g} />
            <MembersEditor data={g} />
          </div>
        )}
      </QueryState>
    </>
  )
}
