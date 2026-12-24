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
const fs = require('node:fs')
const path = require('node:path')
const { getRoomDataDir } = require('./room-meta.js')

const DEFAULT_AUTH_TTL_MS = 24 * 60 * 60 * 1000

/** @type {Map<string, string>} */
const ownSecrets = new Map()

/**
 * A random secret made on first use and kept next to the rooms.
 * @returns {string}
 */
function ownSecret () {
  const dir = getRoomDataDir()
  const known = ownSecrets.get(dir)
  if (known) return known
  const file = path.join(dir, 'server-secret')
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true })
    const mine = `${file}.${process.pid}`
    fs.writeFileSync(mine, randomBytes(32).toString('base64url'), { mode: 0o600 })
    try {
      // Unlike a rename, this keeps the file of a process that was first.
      fs.linkSync(mine, file)
    } catch (err) {
      if (/** @type {any} */ (err).code !== 'EEXIST') throw err
    } finally {
      fs.unlinkSync(mine)
    }
  }
  const secret = fs.readFileSync(file, 'utf8').trim()
  if (!secret) throw new Error(`${file} is empty. Delete it or set ROOM_SECRET.`)
  ownSecrets.set(dir, secret)
  return secret
}

/** @returns {string} */
function getRoomSecret () {
  return process.env.ROOM_SECRET?.trim() || ownSecret()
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

const UNLOCK_MAX_FAILURES = 5
const UNLOCK_BLOCK_MS = 60_000
/** @type {Map<string, { failures: number, until: number }>} */
const unlockTries = new Map()

/**
 * One try at a room's password. Five wrong ones close it for a minute, as on the Worker.
 * @param {string} roomId
 * @param {string} password
 * @param {string} stored
 * @param {number} [now]
 * @returns {'ok' | 'wrong' | 'wait'}
 */
function tryPassword (roomId, password, stored, now = Date.now()) {
  const tries = unlockTries.get(roomId) ?? { failures: 0, until: 0 }
  if (now < tries.until) return 'wait'
  if (verifyPassword(password, stored)) {
    unlockTries.delete(roomId)
    return 'ok'
  }
  const failures = tries.failures + 1
  unlockTries.set(roomId, failures < UNLOCK_MAX_FAILURES
    ? { failures, until: 0 }
    : { failures: 0, until: now + UNLOCK_BLOCK_MS })
  return 'wrong'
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
  tryPassword,
}
