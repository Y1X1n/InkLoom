import { Check, CircleCheck, Settings2, Unplug, Zap } from 'lucide-react'
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import {
  friendlyFailure,
  type Provider,
  type ProviderId,
  providerNames,
  readProviders,
  testProvider,
} from './aiTransport'
import { Dialog } from './Library'

type Controls = { open: () => void; version: number; preferred: ProviderId | null }
const ControlsContext = createContext<Controls>({ open: () => {}, version: 0, preferred: null })

export function ModelHost({ children }: { children: ReactNode }) {
  const [opened, setOpened] = useState(false)
  const [version, bump] = useState(0)
  const [preferred, prefer] = useState<ProviderId | null>(null)
  const invalidate = (provider?: ProviderId) => {
    if (provider) prefer(provider)
    bump((v) => v + 1)
  }
  return (
    <ControlsContext.Provider value={{ open: () => setOpened(true), version, preferred }}>
      {children}
      {opened && (
        <Settings close={() => setOpened(false)} invalidate={invalidate} preferred={preferred} />
      )}
    </ControlsContext.Provider>
  )
}

export function SettingsButton({ style = 'btn' }: { style?: string }) {
  const { open } = useContext(ControlsContext)
  return (
    <button type="button" className={style} aria-label="模型设置" title="模型设置" onClick={open}>
      <Settings2 />
      <span>模型设置</span>
    </button>
  )
}

export function useProviders() {
  const { version, preferred } = useContext(ControlsContext)
  const [state, setState] = useState<{
    version: number
    providers: Provider[]
    problem: string
  } | null>(null)
  const [chosen, choose] = useState<ProviderId | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    void readProviders(controller.signal)
      .then((providers) => {
        if (!controller.signal.aborted) setState({ version, providers, problem: '' })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setState({ version, providers: [], problem: friendlyFailure(error) })
      })
    return () => controller.abort()
  }, [version])
  const loading = state?.version !== version
  const providers = loading ? [] : state.providers
  const active =
    providers.find((p) => p.configured && p.id === (chosen ?? preferred)) ??
    providers.find((p) => p.configured)
  return { providers, choose, active, loading, problem: loading ? '' : state.problem }
}

type SettingsProps = {
  close: () => void
  invalidate: (provider?: ProviderId) => void
  preferred: ProviderId | null
}
type Action = 'configure' | 'test' | 'clear'
function Settings({ close, invalidate, preferred }: SettingsProps) {
  const [initial] = useState(preferred)
  const [provider, select] = useState<ProviderId>(initial ?? 'openai')
  const [entries, setEntries] = useState<Provider[]>([])
  const [model, setModel] = useState('')
  const [pending, setPending] = useState<'test' | 'clear' | null>(null)
  const [message, setMessage] = useState('')
  const [issue, setIssue] = useState('')
  const [busy, setBusy] = useState(true)
  const active = entries.find((p) => p.id === provider)
  const available = !!active?.configured && !!active.configId
  const password = useRef<HTMLInputElement>(null)
  const operation = useRef<AbortController | null>(null)
  const wipe = () => {
    if (password.current) password.current.value = ''
  }
  useEffect(() => {
    const controller = new AbortController()
    operation.current = controller
    void readProviders(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setEntries(data)
        const item =
          data.find((p) => p.id === initial && p.configured) ??
          data.find((p) => p.configured) ??
          data.find((p) => p.id === 'openai')
        if (item) {
          select(item.id)
          setModel(item.model ?? '')
        }
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setIssue(friendlyFailure(e))
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false)
      })
    return () => {
      operation.current?.abort()
    }
  }, [initial])

  function exit() {
    operation.current?.abort()
    wipe()
    invalidate()
    close()
  }
  const reset = () => {
    setMessage('')
    setIssue('')
    setPending(null)
  }
  async function perform(action: Action) {
    if (busy || !active) return
    const controller = new AbortController()
    operation.current = controller
    setBusy(true)
    reset()
    try {
      if (action === 'test') {
        if (!active.configId) return
        if (model.trim() !== active.model || password.current?.value) {
          setIssue('请先保存更改，再测试当前模型。')
          return
        }
        await testProvider(provider, active.configId, controller.signal)
        if (!controller.signal.aborted) setMessage('连接成功。')
        return
      }
      let request: Promise<Provider[]>
      if (action === 'configure') {
        // Uncontrolled, unnamed field. Its only use is this same-origin POST.
        // Clear it before the first await, even on validation/network failure.
        const apiKey = password.current?.value.trim() ?? ''
        wipe()
        if (!model.trim() || !apiKey) {
          setIssue('请填写模型 ID 和 API 密钥。')
          return
        }
        request = readProviders(controller.signal, {
          action,
          provider,
          model: model.trim(),
          apiKey,
        })
      } else {
        if (!active.configId) return
        wipe()
        request = readProviders(controller.signal, { action, provider, configId: active.configId })
      }
      const data = await request
      if (controller.signal.aborted) return
      setEntries(data)
      setModel(data.find((p) => p.id === provider)?.model ?? '')
      invalidate(action === 'configure' ? provider : undefined)
      setMessage(action === 'configure' ? '配置已保存。仅当前本机服务进程可用。' : '已清除配置。')
    } catch (e) {
      if (!controller.signal.aborted) setIssue(friendlyFailure(e))
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return (
    <Dialog title="模型设置" close={exit}>
      <section className="stack model-settings">
        <p className="muted">
          密钥只交给这台电脑上的服务，保存在进程内存中。服务重启后需重新配置。不要在共享电脑上保留密钥。
        </p>
        <label>
          服务商
          <select
            value={provider}
            disabled={busy}
            onChange={(e) => {
              const name = e.target.value as ProviderId
              wipe()
              reset()
              select(name)
              setModel(entries.find((p) => p.id === name)?.model ?? '')
            }}
          >
            {(['openai', 'deepseek'] as const).map((id) => (
              <option key={id} value={id}>
                {providerNames[id]}
              </option>
            ))}
          </select>
        </label>
        <div className="model-current">
          {available ? (
            <>
              <CircleCheck />
              已配置 · {active?.model}
            </>
          ) : busy ? (
            '正在核对…'
          ) : (
            '未配置模型'
          )}
        </div>
        <label>
          模型 ID
          <input
            value={model}
            maxLength={96}
            autoComplete="off"
            spellCheck={false}
            disabled={busy || !active}
            onChange={(event) => {
              reset()
              setModel(event.target.value)
            }}
            placeholder="填写服务商提供的模型标识"
          />
        </label>
        <label>
          API 密钥
          <input
            ref={password}
            type="password"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            disabled={busy || !active}
            onChange={reset}
            placeholder={available ? '重新输入以替换当前配置' : '仅提交给本机服务'}
          />
        </label>
        <div className="actions">
          <button
            type="button"
            className="btn primary"
            disabled={busy || !active}
            onClick={() => void perform('configure')}
          >
            <Check />
            保存配置
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy || !available}
            onClick={() => {
              reset()
              if (model.trim() !== active?.model || password.current?.value) {
                setIssue('请先保存更改，再测试当前模型。')
                return
              }
              setPending('test')
            }}
          >
            <Zap />
            测试连接
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={busy || !available}
            onClick={() => {
              reset()
              setPending('clear')
            }}
          >
            <Unplug />
            清除配置
          </button>
        </div>
        {pending && (
          <div className="warning stack">
            <p>
              {pending === 'test'
                ? '将使用以上已保存的模型发送一条固定测试消息，不含作品。服务商可能收费。'
                : '本机所有窗口将无法继续使用这组配置。要继续吗？'}
            </p>
            <div className="actions">
              <button type="button" className="btn" onClick={reset}>
                取消
              </button>
              <button type="button" className="btn primary" onClick={() => void perform(pending)}>
                {pending === 'test' ? '确认测试' : '确认清除'}
              </button>
            </div>
          </div>
        )}
        {busy && available && <p role="status">正在与本机服务核对，关闭窗口即可停止等待。</p>}
        {message && (
          <p role="status" className="model-current">
            {message}
          </p>
        )}
        {issue && (
          <div role="alert" className="inline-error">
            {issue}
          </div>
        )}
      </section>
    </Dialog>
  )
}
