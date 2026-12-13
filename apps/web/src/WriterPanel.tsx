import type { GenerationTask } from '@inkloom/core'
import { GENERATION_LIMITS } from '@inkloom/shared'
import { Check, ListTree, PenLine, Redo, RotateCcw, Sparkles, Square, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { type ProviderId, providerNames } from './aiTransport'
import { labels } from './graph'
import { useGeneration, type WriterInput } from './useGeneration'
import './writer.css'

const modes = {
  outline: {
    icon: ListTree,
    title: '生成大纲',
    original: '现有节拍',
    target: '追加到本章大纲',
    hint: '例如：给出五个逐步升级的悬念，结尾留钩子。',
  },
  continue: {
    icon: PenLine,
    title: '续写正文',
    original: '章末原文（最多 500 字符）',
    target: '追加到章末',
    hint: '例如：从开门声写起，不直接揭示来客的身份。',
  },
  rewrite: {
    icon: Redo,
    title: '改写选段',
    original: '所选原文',
    target: '只替换选中文字',
    hint: '例如：保留情节和人名，用动作代替心理描写。',
  },
}
const stageLabel = {
  checking: '核对原稿中…',
  generating: '正在生成…',
  ready: '草稿待采纳',
  cancelled: '已停止',
  failed: '生成失败',
}

function StreamingText({ text, busy }: { text: string; busy: boolean }) {
  const box = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  useEffect(() => {
    const node = box.current
    if (node && busy && follow.current && text) node.scrollTop = node.scrollHeight
  }, [text, busy])
  return (
    <pre
      ref={box}
      data-testid="ai-draft"
      className="writer-output"
      onScroll={(event) => {
        const el = event.currentTarget
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 34
      }}
    >
      {text}
    </pre>
  )
}

type Props = WriterInput & { close: () => void }
export function WriterPanel(props: Props) {
  const ai = useGeneration(props)
  const { attempt, models, prepared, task, busy, blocked } = ai
  const mode = modes[task]
  // Display the frozen outgoing body until a new request has been authorized.
  const snapshot = attempt && !ai.approved ? attempt.source : prepared.candidate
  const plan = snapshot?.plan ?? prepared.plan
  const original = snapshot?.original ?? prepared.original
  return (
    <section className="writer" aria-label="AI 写作助手">
      <div className="writer-head">
        <h3>
          <Sparkles /> AI 助手
        </h3>
        <select
          aria-label="AI 模型"
          disabled={!!attempt || !models.active}
          value={models.active?.id ?? ''}
          onChange={(e) => models.choose(e.target.value as ProviderId)}
        >
          {!models.active && (
            <option value="">{models.loading ? '检查本机配置…' : '暂无可用模型'}</option>
          )}
          {models.providers.map((p) => (
            <option key={p.id} value={p.id} disabled={!p.configured}>
              {providerNames[p.id]} · {p.configured ? p.model : '未配置'}
            </option>
          ))}
        </select>
        <button
          className="icon"
          type="button"
          title="关闭并丢弃预览"
          aria-label="关闭 AI 助手"
          onClick={props.close}
        >
          <X />
        </button>
      </div>
      <div className="writer-scroll" key={attempt?.source.request.requestId ?? 'prepare'}>
        {!models.loading && !models.active && (
          <div className="writer-setup">
            <span role="status">
              {models.problem || '未配置模型。可离线写作，也可在此预览拟发送的内容。'}
            </span>
            <details>
              <summary>如何启用 AI？</summary>
              <p>
                在本机 AI 服务进程中配置一组环境变量，重启服务并刷新。不要把密钥写入正文或写作要求。
              </p>
              <code>INKLOOM_OPENAI_API_KEY + INKLOOM_OPENAI_MODEL</code>
              <code>INKLOOM_DEEPSEEK_API_KEY + INKLOOM_DEEPSEEK_MODEL</code>
            </details>
          </div>
        )}
        {!attempt ? (
          <>
            <div className="writer-modes">
              {(Object.keys(modes) as GenerationTask[]).map((key) => {
                const ModeIcon = modes[key].icon
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={task === key}
                    onClick={() => ai.setTask(key)}
                  >
                    <ModeIcon />
                    {modes[key].title}
                  </button>
                )
              })}
            </div>
            <textarea
              aria-label="写作要求"
              rows={2}
              value={ai.instruction}
              maxLength={GENERATION_LIMITS.instruction}
              placeholder={`写作要求（选填） · ${mode.hint}`}
              onChange={(e) => ai.setInstruction(e.target.value)}
            />
            {prepared.error && (
              <span role="alert" className="writer-error">
                {prepared.error}
              </span>
            )}
          </>
        ) : (
          <div className="writer-progress">
            <b>
              {mode.title} · {mode.target}
            </b>
            <span role="status">{blocked ? '草稿已过期' : stageLabel[attempt.stage]}</span>
          </div>
        )}
        {(attempt || task === 'rewrite') && original !== undefined && (
          <div className="writer-before">
            <small>{mode.original}</small>
            <pre data-testid="ai-original">{original || '（当前为空）'}</pre>
          </div>
        )}
        {attempt && (
          <>
            {attempt.text && <StreamingText text={attempt.text} busy={busy} />}
            {(blocked || attempt.problem) && (
              <span role="alert" className="writer-error">
                {blocked || attempt.problem}
              </span>
            )}
            <small>未采纳草稿只在此面板保留。关闭、换章或刷新后将丢弃。</small>
            {!blocked &&
              attempt.stage === 'ready' &&
              task !== 'outline' &&
              props.chapter.pendingDelta && (
                <small className="writer-error">
                  采纳后正文会改变，本章尚未确认的状态提案将失效。
                </small>
              )}
          </>
        )}
        {plan && (
          <>
            <div className="writer-path">
              <b>
                {labels[plan.preview.branchStatus]} · {plan.preview.projectTitle} /{' '}
                {plan.preview.nodeTitle}
              </b>
              <span>
                {plan.preview.characters.toLocaleString('zh-CN')} 字符 · 约{' '}
                {plan.preview.totalTokens.toLocaleString('zh-CN')} tokens
              </span>
            </div>
            <details className="writer-request">
              <summary>查看发送内容</summary>
              <p>
                仅在授权并点击「开始生成」或「重试」后发送。模型服务只接收两段消息和模型参数，编号与任务类型由本机处理。
              </p>
              {plan.preview.truncated && <p>按预算裁剪了部分上下文，以此处实际消息为准。</p>}
              <div className="writer-source-list">
                {plan.slots
                  .filter((slot) => slot.text)
                  .map((slot) => (
                    <span key={slot.id}>
                      {slot.title}
                      {slot.truncated ? ' · 已裁剪' : ''}
                    </span>
                  ))}
              </div>
              <pre className="writer-plain">
                {plan.request.messages.map((m) => m.content).join('\n\n')}
              </pre>
              <details>
                <summary>查看原始请求 JSON</summary>
                <pre data-testid="ai-request">
                  {JSON.stringify(snapshot?.request ?? plan.request, null, 2)}
                </pre>
              </details>
            </details>
          </>
        )}
        {!busy && !blocked && models.active && (
          <>
            <p className="writer-disclaimer">
              发送范围：作品名与简介、全局设定、当前分支上文、本章正文或选段及写作要求。可能产生费用，停止后仍可能计费。
            </p>
            {props.lib.status !== 'saved' && (
              <span role="status">请先保存原稿，确认版本后再生成。</span>
            )}
          </>
        )}
      </div>
      <div className="writer-actions">
        {!busy && !blocked && (
          <label>
            <input
              type="checkbox"
              aria-label="允许发送本次内容"
              disabled={!ai.canSend}
              checked={ai.approved}
              onChange={(e) => ai.authorize(e.target.checked)}
            />
            {attempt ? '允许重新发送' : '允许发送本次内容'}
          </label>
        )}
        <div>
          {busy ? (
            <button type="button" className="btn small" onClick={ai.cancel}>
              <Square />
              停止生成
            </button>
          ) : (
            <>
              {attempt && (
                <button
                  type="button"
                  className="btn ghost small"
                  disabled={ai.applying}
                  onClick={ai.discard}
                >
                  丢弃草稿
                </button>
              )}
              {!blocked && (
                <button
                  type="button"
                  disabled={!ai.approved}
                  className={`btn small ${attempt?.stage !== 'ready' ? 'primary' : ''}`}
                  onClick={() => void ai.submit()}
                >
                  {attempt ? (
                    <>
                      <RotateCcw />
                      重试
                    </>
                  ) : (
                    <>
                      <Sparkles />
                      开始生成
                    </>
                  )}
                </button>
              )}
              {!blocked && attempt?.stage === 'ready' && (
                <button
                  className="btn small primary"
                  type="button"
                  disabled={ai.applying}
                  onClick={() => void ai.accept()}
                >
                  <Check />
                  采纳草稿
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  )
}
