import { AUTO_LIMITS, type AutoPilot, type AutoPlan } from '@inkloom/core'
import {
  BookOpen,
  Check,
  CircleDot,
  FilePenLine,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
} from 'lucide-react'
import { useState } from 'react'
import { type ProviderId, providerNames } from './aiTransport'
import { Dialog } from './Library'
import { SettingsButton } from './Models'
import { type AutoEntry, useAutoBook } from './useAutoBook'
import type { Workspace } from './useManuscript'
import './auto.css'

type Run = ReturnType<typeof useAutoBook>

function Brief({ run }: { run: Run }) {
  const { spec, changeSpec } = run
  return (
    <div className="stack brief">
      <label>
        故事创意
        <textarea
          aria-label="故事创意"
          rows={3}
          maxLength={AUTO_LIMITS.premise}
          placeholder="谁遇到了一件什么事？写一句话就能开始。"
          value={spec.premise}
          onChange={(e) => changeSpec({ ...spec, premise: e.target.value })}
        />
      </label>
      <div className="fields">
        <label>
          作品名称
          <input
            maxLength={AUTO_LIMITS.title}
            placeholder="留空由 AI 拟定"
            value={spec.title}
            onChange={(e) => changeSpec({ ...spec, title: e.target.value })}
          />
        </label>
        <label>
          题材
          <input
            maxLength={AUTO_LIMITS.genre}
            placeholder="如：悬疑、奇幻（选填）"
            value={spec.genre}
            onChange={(e) => changeSpec({ ...spec, genre: e.target.value })}
          />
        </label>
        <label>
          章节数
          <input
            type="number"
            min={1}
            max={AUTO_LIMITS.chapters}
            value={spec.count}
            onChange={(e) => changeSpec({ ...spec, count: e.target.value })}
          />
        </label>
        <label>
          每章目标字数
          <input
            type="number"
            min={AUTO_LIMITS.minWords}
            max={AUTO_LIMITS.maxWords}
            value={spec.words}
            onChange={(e) => changeSpec({ ...spec, words: e.target.value })}
          />
        </label>
      </div>
      <small>1–10 章，每章目标 300–1,800 字。实际长度由模型决定。</small>
    </div>
  )
}

function PlanEditor({ plan, run }: { plan: AutoPlan; run: Run }) {
  const [draft, setDraft] = useState(plan)
  const [rules, setRules] = useState(plan.rules.join('\n'))
  return (
    <form
      className="stack plan-editor"
      onSubmit={(e) => {
        e.preventDefault()
        void run.revise({
          ...draft,
          rules: rules
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
        })
      }}
    >
      <label>
        书名
        <input
          required
          maxLength={160}
          value={draft.title}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      </label>
      <label>
        全书梗概
        <textarea
          required
          rows={3}
          aria-label="全书梗概"
          maxLength={700}
          value={draft.synopsis}
          onChange={(e) => setDraft({ ...draft, synopsis: e.target.value })}
        />
      </label>
      <label>
        世界规则（每行一条）
        <textarea
          aria-label="世界规则（每行一条）"
          required
          value={rules}
          rows={3}
          onChange={(e) => setRules(e.target.value)}
        />
      </label>
      <small>保留 1–8 条规则，每条至多 180 字符。</small>
      {draft.chapters.map((chapter, i) => (
        <label key={String(i) + chapter.title}>
          第 {i + 1} 章摘要
          <textarea
            required
            rows={2}
            aria-label={`第 ${i + 1} 章摘要`}
            maxLength={300}
            value={chapter.summary}
            onChange={(e) =>
              setDraft({
                ...draft,
                chapters: draft.chapters.map((c, j) =>
                  i === j ? { ...c, summary: e.target.value } : c,
                ),
              })
            }
          />
        </label>
      ))}
      {run.problem && (
        <div role="alert" className="inline-error">
          {run.problem}
        </div>
      )}
      <div className="actions">
        <button className="btn primary" type="submit" disabled={run.saving}>
          <Check />
          保存总纲
        </button>
        <button className="btn" type="button" disabled={run.saving} onClick={() => run.edit(false)}>
          取消
        </button>
      </div>
    </form>
  )
}

function Progress({ run, record }: { run: Run; record: AutoPilot }) {
  const { completed, plan, spec } = record
  const total = spec.chapterCount
  const done = record.status === 'complete'
  const current = plan?.chapters[completed]
  const progress = completed + Number(!!plan)
  return (
    <div className="stack auto-progress">
      <div className="auto-status">
        <div>
          <h3>{run.linked?.title}</h3>
          <p role="status">
            {run.running ? run.stage : done ? '创作完成' : '已暂停，可从断点继续'}
          </p>
        </div>
        <b data-testid="auto-progress">
          已写 {completed}/{total} 章
        </b>
      </div>
      <progress value={progress} max={total + 1} aria-label="整书创作进度" />
      {run.partial && (
        <pre className="auto-partial" data-testid="auto-stream">
          {run.partial}
        </pre>
      )}
      {plan && (
        <details className="plan-info">
          <summary>查看总纲与人物设定</summary>
          <div className="stack">
            <p>{plan.synopsis}</p>
            <p>文风：{plan.style}</p>
            {plan.characters.map((hero) => (
              <p key={hero.name}>
                <b>{hero.name}：</b>
                {hero.description}
              </p>
            ))}
            <p>规则：{plan.rules.join('；')}</p>
          </div>
        </details>
      )}
      <ol className="auto-timeline">
        <li>
          {plan ? <Check /> : <CircleDot />}
          <span>规划全书</span>
          <small>{plan ? '已保存' : run.running ? '构思中' : '待规划'}</small>
        </li>
        {Array.from({ length: total }, (_, i) => {
          const row = plan?.chapters[i]
          const tip =
            i < completed ? '已保存' : run.running && row === current && row ? '创作中' : '待写'
          return (
            <li key={String(i) + (row?.title ?? '')} className={i < completed ? 'written' : ''}>
              {i < completed ? <Check /> : <CircleDot />}
              <span>
                第 {i + 1} 章 {row?.title}
                {row && <small>{row.summary}</small>}
              </span>
              <small>{tip}</small>
            </li>
          )
        })}
      </ol>
      {!run.running && plan && !completed && (
        <div className="actions">
          <button
            type="button"
            className="btn small"
            disabled={run.saving}
            onClick={() => run.edit(true)}
          >
            <FilePenLine />
            编辑总纲
          </button>
          {record.previousPlan && (
            <button
              type="button"
              className="btn small"
              disabled={run.saving}
              onClick={() => void run.revise()}
            >
              <RotateCcw />
              撤销总纲修改
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function Confirmation({ run }: { run: Run }) {
  const { prepared, models, linked } = run
  const first = prepared.step
  const initialPlan = first?.request.task === 'plan'
  const calls = prepared.stopAfterPlan ? 1 : prepared.budget?.remainingRequests
  return (
    <>
      <div className="provider-line">
        <label>
          AI 模型
          <select
            aria-label="AI 模型"
            disabled={!models.active}
            value={models.active?.id ?? ''}
            onChange={(e) => models.choose(e.target.value as ProviderId)}
          >
            {!models.active && (
              <option value="">{models.loading ? '正在读取配置…' : '暂无可用模型'}</option>
            )}
            {models.providers.map((p) => (
              <option key={p.id} value={p.id} disabled={!p.configured}>
                {providerNames[p.id]} · {p.configured ? p.model : '未配置'}
              </option>
            ))}
          </select>
        </label>
        <SettingsButton />
      </div>
      {!models.active && !models.loading && (
        <p className="muted">{models.problem || '请先在「模型设置」保存模型 ID 和密钥。'}</p>
      )}
      {!linked?.autopilot?.plan && (
        <label className="auto-check">
          <input
            type="checkbox"
            checked={run.review}
            onChange={(e) => run.setReview(e.target.checked)}
          />
          总纲完成后先停
        </label>
      )}
      {prepared.error && (
        <p role="alert" className="inline-error">
          {prepared.error}
        </p>
      )}
      {!!first && !!calls && (
        <div className="auto-scope stack">
          <b data-testid="auto-budget">
            {initialPlan
              ? `1 次规划${calls > 1 ? ` + ${calls - 1} 次正文` : ''}`
              : `${calls} 次正文`}{' '}
            · 最多 {calls} 次请求
          </b>
          <p>
            发送给所选模型：本书的创意、书名、题材与写作目标。
            {!prepared.stopAfterPlan && '后续逐章发送本书的设定、本章摘要和节拍、已写章节节选。'}
            单次输入预估上限 12,000 tokens，输出最多 4,096 tokens。
          </p>
          <details>
            <summary>查看首个请求</summary>
            <p>
              约 {first.preview.totalTokens.toLocaleString('zh-CN')} 输入
              tokens，实际计费以服务商为准。
            </p>
            <pre className="paper" data-testid="auto-request">
              {first.request.messages.map((m) => m.content).join('\n\n')}
            </pre>
          </details>
        </div>
      )}
      <p className="muted">
        {linked ? '只续写未完成部分。' : '将新建独立书稿，不覆盖已有作品。'}
        不会自动发布。请保持此页打开，关闭后须重新授权续写。每次请求可能产生费用，暂停后已发出的部分仍可能计费。
      </p>
    </>
  )
}

export function AutoStudio({
  entry,
  lib,
  close,
}: {
  entry: AutoEntry
  lib: Workspace
  close: () => void
}) {
  const run = useAutoBook(lib, entry)
  const record = run.linked?.autopilot
  const done = record?.status === 'complete'
  const cancel = () => {
    if (run.running) {
      run.pause()
      return
    }
    if (run.editing) {
      if (!run.saving) run.edit(false)
      return
    }
    if (!run.saving) close()
  }
  return (
    <Dialog title={run.editing ? '编辑总纲' : '一键创作'} close={cancel} wide>
      {run.editing && record?.plan ? (
        <PlanEditor plan={record.plan} run={run} />
      ) : (
        <div className="auto-studio stack">
          {record ? <Progress record={record} run={run} /> : <Brief run={run} />}
          {run.problem && (
            <p role="alert" className="inline-error">
              {run.problem}
            </p>
          )}
          {!run.running && !done && <Confirmation run={run} />}
          <div className="auto-actions">
            {run.running ? (
              <>
                <span>{run.models.active?.model} · 请保持页面打开</span>
                <button type="button" className="btn" disabled={run.stopping} onClick={run.pause}>
                  <Pause />
                  暂停创作
                </button>
              </>
            ) : (
              <>
                {!done && (
                  <label className="auto-check">
                    <input
                      type="checkbox"
                      disabled={!run.canStart}
                      checked={run.approved}
                      onChange={(e) => run.authorize(e.target.checked)}
                    />
                    <span>
                      允许本次自动创作
                      {run.prepared.candidate && run.models.active && (
                        <span data-testid="auto-consent-scope">
                          <small>
                            发送本书内容至 {providerNames[run.prepared.candidate.request.provider]}{' '}
                            · {run.models.active.model}
                          </small>
                          <small>最多 {run.prepared.candidate.limit} 次请求 · 可能收费</small>
                        </span>
                      )}
                    </span>
                  </label>
                )}
                <div className="actions">
                  {record && (
                    <button type="button" className={done ? 'btn primary' : 'btn'} onClick={close}>
                      <BookOpen />
                      打开书稿
                    </button>
                  )}
                  {!done && (
                    <button
                      type="button"
                      className="btn primary"
                      disabled={!run.approved}
                      onClick={() => void run.begin()}
                    >
                      {record ? (
                        <>
                          <Play />
                          继续创作
                        </>
                      ) : (
                        <>
                          <Sparkles />
                          开始创作
                        </>
                      )}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </Dialog>
  )
}
