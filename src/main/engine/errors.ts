export type EngineErrorKind = 'auth' | 'tls' | 'dns' | 'refused' | 'timeout' | 'closed' | 'folder' | 'cancelled' | 'sink' | 'unknown'

/**
 * The only error an engine rejects with. The message is written for the user and is safe to
 * log: it never contains credentials or raw protocol traffic.
 */
export class EngineError extends Error {
  constructor(
    readonly kind: EngineErrorKind,
    message: string
  ) {
    super(message)
    this.name = 'EngineError'
  }
}

export const cancelled = () => new EngineError('cancelled', 'Cancelled')

interface ErrorLike {
  code?: unknown
  message?: unknown
  authenticationFailed?: unknown
  tlsFailed?: unknown
  responseText?: unknown
  serverResponseCode?: unknown
  _err?: unknown
}

const DNS = ['ENOTFOUND', 'EAI_AGAIN', 'EAI_NODATA', 'EAI_NONAME']
const UNREACHABLE = ['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EACCES', 'EADDRNOTAVAIL']
const TIMEOUT = ['ETIMEDOUT', 'ETIMEOUT', 'CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT']
const CLOSED = ['ECONNRESET', 'EPIPE', 'NoConnection', 'EConnectionClosed', 'StateLogout', 'ClosedAfterConnectText', 'ClosedAfterConnectTLS']
const CERTIFICATE: Record<string, string> = {
  CERT_HAS_EXPIRED: 'it has expired',
  CERT_NOT_YET_VALID: 'it is not valid yet',
  ERR_TLS_CERT_ALTNAME_INVALID: 'it was issued for a different server name',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'it is self-signed',
  SELF_SIGNED_CERT_IN_CHAIN: 'it was not issued by a trusted authority',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'it was not issued by a trusted authority',
  UNABLE_TO_GET_ISSUER_CERT: 'it was not issued by a trusted authority',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'it was not issued by a trusted authority',
  CERT_REVOKED: 'it has been revoked'
}

/** The server's own explanation, shortened, for appending to a message. */
function serverText(err: ErrorLike): string {
  if (typeof err.responseText !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  const text = err.responseText.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 200)
  return text ? ` The server said: “${text}”` : ''
}

/** Turn whatever the IMAP library or the network layer threw into an EngineError. */
export function toEngineError(raw: unknown, config: { host: string; port: number }): EngineError {
  if (raw instanceof EngineError) return raw
  const err = (raw && typeof raw === 'object' ? raw : {}) as ErrorLike
  const inner = (err._err && typeof err._err === 'object' ? err._err : {}) as ErrorLike
  const codes = [err.code, inner.code].filter((c): c is string => typeof c === 'string')
  const has = (list: string[]) => codes.some((c) => list.includes(c))
  const server = `${config.host}:${config.port}`

  if (err.authenticationFailed) {
    return new EngineError(
      'auth',
      `The server rejected the username or password. Some providers need an application-specific password, or IMAP access to be turned on first.${serverText(err)}`
    )
  }
  const certificate = codes.find((c) => c in CERTIFICATE)
  if (certificate) return new EngineError('tls', `The security certificate of ${config.host} was not accepted: ${CERTIFICATE[certificate]}.`)
  if (has(DNS)) return new EngineError('dns', `The server name ${config.host} could not be found. Check the spelling and your internet connection.`)
  if (has(UNREACHABLE)) return new EngineError('refused', `Could not connect to ${server}. Check the server name and port.`)
  if (has(TIMEOUT)) return new EngineError('timeout', `${server} did not respond in time. Check the port and security setting.`)
  if (err.tlsFailed || codes.some((c) => c.startsWith('ERR_SSL') || c.startsWith('ERR_TLS') || c === 'EPROTO' || c === 'STARTTLS_INJECTION')) {
    return new EngineError('tls', `A secure connection to ${server} could not be set up. Check that the port matches the security setting (usually 993 for TLS, 143 for STARTTLS).`)
  }
  if (has(CLOSED)) return new EngineError('closed', `The connection to ${server} was closed unexpectedly.${serverText(err)}`)
  return new EngineError('unknown', `The mail server reported a problem${codes[0] ? ` (${codes[0].slice(0, 60)})` : ''}.${serverText(err)}`)
}
