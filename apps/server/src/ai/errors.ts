const codes = {
  invalid_request: 400,
  invalid_credentials: 400,
  config_changed: 409,
  not_configured: 409,
  busy: 409,
  duplicate: 409,
  unauthorized: 502,
  insufficient_balance: 502,
  model_unavailable: 502,
  rate_limited: 429,
  timeout: 504,
  truncated: 502,
  empty: 502,
  refused: 422,
  upstream: 502,
} as const
export type AiFailure = keyof typeof codes

/** Fixed codes are the only errors that can leave the gateway. */
export class AiError extends Error {
  constructor(readonly code: AiFailure) {
    super(code)
  }
  get status() {
    return codes[this.code]
  }
}
