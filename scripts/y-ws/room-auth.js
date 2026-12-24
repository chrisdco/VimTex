/**
 * Capability tokens for room access (HMAC + opaque edit secrets).
 * Shared by the WS server and Next API routes via createRequire / require.
 *
 * View token = HMAC-SHA256(secret, "ro:" + roomId) truncated base64url.
 * Edit secret = opaque random stored in room meta (guest capability).
 * Auth token = expiryMs.sig — unlocks password-protected rooms for a session.
 *
 * Once a room has editSecret, knowing the room id alone is not enough to write.
 */
const { createHmac, createHash, timingSafeEqual, scryptSync, randomBytes } = require('node:crypto')

const DEV_FALLBACK_SECRET = 'vimtex-dev-room-secret'
const DEFAULT_AUTH_TTL_MS = 24 * 60 * 60 * 1000

/**
 * @returns {string}
 */
function getRoomSecret () {
  const fromEnv = process.env.ROOM_SECRET
  if (typeof fromEnv === 'string' && fromEnv.trim().length > 0) {
    return fromEnv.trim()
  }
  if (process.env.NODE_ENV === 'production') {
    console.warn(
      '[vimtex] ROOM_SECRET is unset; using a weak built-in secret. Set ROOM_SECRET in production.',
    )
  }
  return DEV_FALLBACK_SECRET
}

/**
 * @param {string} roomId
 * @param {string} [secret]
 * @param {number} [epoch] Raised to end earlier view links.
 * @returns {string}
 */
function createViewToken (roomId, secret = getRoomSecret(), epoch = 0) {
  if (typeof roomId !== 'string' || roomId.length === 0) {
    throw new Error('roomId required')
  }
  return createHmac('sha256', secret)
    .update(epoch ? `ro:${roomId}:${epoch}` : `ro:${roomId}`, 'utf8')
    .digest('base64url')
    .slice(0, 22)
}

/**
 * @param {string} roomId
 * @param {string | null | undefined} token
 * @param {string} [secret]
 * @returns {boolean}
 */
function verifyViewToken (roomId, token, secret = getRoomSecret(), epoch = 0) {
  if (typeof token !== 'string' || token.length === 0) return false
  if (typeof roomId !== 'string' || roomId.length === 0) return false
  const expected = createViewToken(roomId, secret, epoch)
  try {
    const a = Buffer.from(token)
    const b = Buffer.from(expected)
    if (a.length !== b.length) return false
    return timingSafeEqual(a, b)
  } catch {
    return false
  }
}

/** @returns {string} Opaque edit capability for a room (store in room meta). */
function createEditSecret () {
  return randomBytes(24).toString('base64url')
}

/**
 * @param {string | null | undefined} presented
 * @param {string | null | undefined} stored
 * @returns {boolean}
 */
function verifyEditSecret (presented, stored) {
  if (typeof presented !== 'string' || presented.length === 0) return false
  if (typeof stored !== 'string' || stored.length === 0) return false
  if (stored.startsWith('sha256:')) {
    return verifyHashedEditSecret(presented, stored.slice(7))
  }
  try {
    const a = Buffer.from(presented)
    const b = Buffer.from(stored)
    if (a.length !== b.length) return false
    return timingSafeEqual(a, b)
  } catch {
    return false
  }
}

/**
 * @param {string} secret
 * @returns {string} hex SHA-256
 */
function hashEditSecret (secret) {
  return createHash('sha256').update(secret, 'utf8').digest('hex')
}

/**
 * @param {string} presented
 * @param {string} storedHex
 * @returns {boolean}
 */
function verifyHashedEditSecret (presented, storedHex) {
  if (typeof presented !== 'string' || presented.length === 0) return false
  if (typeof storedHex !== 'string' || storedHex.length === 0) return false
  const actual = hashEditSecret(presented)
  try {
    const a = Buffer.from(actual, 'hex')
    const b = Buffer.from(storedHex, 'hex')
    if (a.length !== b.length) return false
    return timingSafeEqual(a, b)
  } catch {
    return false
  }
}

/**
 * @param {string} roomId
 * @param {number} [ttlMs]
 * @param {string} [secret]
 * @returns {string}
 */
function createAuthToken (roomId, ttlMs = DEFAULT_AUTH_TTL_MS, secret = getRoomSecret()) {
  if (typeof roomId !== 'string' || roomId.length === 0) {
    throw new Error('roomId required')
  }
  const expiresAt = Date.now() + Math.max(60_000, ttlMs)
  const sig = createHmac('sha256', secret)
    .update(`auth:${roomId}:${expiresAt}`, 'utf8')
    .digest('base64url')
    .slice(0, 22)
  return `${expiresAt}.${sig}`
}

/**
 * @param {string} roomId
 * @param {string | null | undefined} token
 * @param {string} [secret]
 * @returns {boolean}
 */
function verifyAuthToken (roomId, token, secret = getRoomSecret()) {
  if (typeof token !== 'string' || token.length === 0) return false
  if (typeof roomId !== 'string' || roomId.length === 0) return false
  const parts = token.split('.')
  if (parts.length !== 2) return false
  const expiresAt = Number(parts[0])
  const sig = parts[1]
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false
  const expected = createHmac('sha256', secret)
    .update(`auth:${roomId}:${expiresAt}`, 'utf8')
    .digest('base64url')
    .slice(0, 22)
  try {
    const a = Buffer.from(sig)
    const b = Buffer.from(expected)
    if (a.length !== b.length) return false
    return timingSafeEqual(a, b)
  } catch {
    return false
  }
}

/**
 * @param {string} password
 * @returns {string} saltHex:hashHex
 */
function hashPassword (password) {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, 32)
  return `${salt.toString('hex')}:${hash.toString('hex')}`
}

/**
 * @param {string} password
 * @param {string | null | undefined} stored
 * @returns {boolean}
 */
function verifyPassword (password, stored) {
  if (typeof password !== 'string' || !stored || typeof stored !== 'string') {
    return false
  }
  const [saltHex, hashHex] = stored.split(':')
  if (!saltHex || !hashHex) return false
  try {
    const salt = Buffer.from(saltHex, 'hex')
    const expected = Buffer.from(hashHex, 'hex')
    const actual = scryptSync(password, salt, expected.length)
    return timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

/**
 * The Node server's copy of verifyPass in lib/team/pass.ts.
 * @param {string} roomId
 * @param {string | null | undefined} pass
 * @param {string} [secret]
 * @returns {{ t: string, r: string, m: string, n: string, a: 'view' | 'edit', i: number, e: number } | null}
 */
function verifyTeamPass (roomId, pass, secret = getRoomSecret()) {
  const [body, sig, extra] = (pass ?? '').split('.')
  if (!body || !sig || extra !== undefined) return null
  const want = Buffer.from(
    createHmac('sha256', secret).update(`team-pass:${body}`, 'utf8').digest('base64url')
  )
  const got = Buffer.from(sig)
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null
  try {
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    return claims.r === roomId && claims.e > Date.now() ? claims : null
  } catch {
    return null
  }
}

/**
 * Who a request to a team room is, from its pass.
 * @param {string} roomId
 * @param {{ teamId?: string | null, passFloor?: Record<string, number> } | null} meta
 * @param {string | null | undefined} pass
 * @returns {{ role: 'view' | 'edit', memberId: string, name: string } | null}
 */
function teamPassAccess (roomId, meta, pass) {
  const claims = verifyTeamPass(roomId, pass)
  if (!claims || !meta?.teamId || claims.t !== meta.teamId) return null
  // "*" is everyone: the room was put in the team's trash.
  if (claims.i <= Math.max(meta.passFloor?.[claims.m] ?? 0, meta.passFloor?.['*'] ?? 0)) return null
  return { role: claims.a, memberId: claims.m, name: claims.n }
}

/**
 * What a plain link may do: everything, unless a team decided otherwise.
 * @param {{ teamId?: string | null, linkPolicy?: string } | null} meta
 * @returns {string}
 */
function linkPolicyOf (meta) {
  return meta?.teamId ? (meta.linkPolicy ?? 'off') : 'edit'
}

/**
 * With ROOM_CREATE=team, a room id nobody has made is not an open door.
 * @param {object | null} meta
 * @returns {boolean}
 */
function needsTeamToExist (meta) {
  return !meta && process.env.ROOM_CREATE === 'team'
}

module.exports = {
  needsTeamToExist,
  verifyTeamPass,
  teamPassAccess,
  linkPolicyOf,
  DEV_FALLBACK_SECRET,
  DEFAULT_AUTH_TTL_MS,
  getRoomSecret,
  createViewToken,
  verifyViewToken,
  createEditSecret,
  verifyEditSecret,
  hashEditSecret,
  createAuthToken,
  verifyAuthToken,
  hashPassword,
  verifyPassword,
}
