/**
 * Capability checks for snapshot HTTP APIs (Level A history hardening).
 * Mirrors WS auth: view token (read), edit secret (write), auth token (password rooms).
 */
const {
  verifyViewToken,
  verifyEditSecret,
  verifyAuthToken,
  teamPassAccess,
  linkPolicyOf,
  needsTeamToExist,
} = require('./room-auth.js')
const {
  readRoomMeta,
  isRoomExpired,
  hasEditAcl,
} = require('./room-meta.js')

/**
 * @typedef {{
 *   edit?: string,
 *   view?: string,
 *   auth?: string,
 *   pass?: string,
 * }} SnapshotCredentials
 */

/**
 * @param {import('next/server').NextRequest | Request} req
 * @returns {SnapshotCredentials}
 */
function parseSnapshotCredentials (req) {
  const h = /** @type {Headers} */ (req.headers)
  return {
    edit: h.get('x-vimtex-edit')?.trim() || undefined,
    view: h.get('x-vimtex-view')?.trim() || undefined,
    auth: h.get('x-vimtex-auth')?.trim() || undefined,
    pass: h.get('x-vimtex-pass')?.trim() || undefined,
  }
}

/**
 * The answer for someone holding a team pass, or null to go on to links.
 * @param {string} roomId
 * @param {any} meta
 * @param {SnapshotCredentials} creds
 * @param {boolean} write
 * @returns {{ ok: true, member: { id: string, name: string } } | { ok: false, status: number, error: string } | null}
 */
function authorizeByPass (roomId, meta, creds, write) {
  if (!meta?.teamId || !creds.pass) return null
  const access = teamPassAccess(roomId, meta, creds.pass)
  if (!access) return { ok: false, status: 401, error: 'This team pass is no longer valid.' }
  if (write && access.role !== 'edit') {
    return { ok: false, status: 403, error: 'You can read this room, not edit it.' }
  }
  return { ok: true, member: { id: access.memberId, name: access.name } }
}

/**
 * Who a new version is by. A member's name comes from their signed pass; what
 * the browser says about itself is kept only as a typed name.
 * @param {{ member?: { id: string, name: string } }} auth
 * @param {any} [typed]
 * @returns {{ name?: string, clientId?: number, memberId?: string } | undefined}
 */
function snapshotAuthor (auth, typed) {
  if (auth.member) return { name: auth.member.name, memberId: auth.member.id }
  if (!typed || typeof typed !== 'object') return undefined
  return {
    ...(typeof typed.name === 'string' ? { name: typed.name } : {}),
    ...(typeof typed.clientId === 'number' ? { clientId: typed.clientId } : {}),
  }
}

/**
 * @param {string} roomId
 * @param {SnapshotCredentials} creds
 * @returns {{ ok: true } | { ok: false, status: number, error: string }}
 */
function authorizeSnapshotRead (roomId, creds) {
  const meta = readRoomMeta(roomId)
  if (isRoomExpired(meta)) {
    return { ok: false, status: 410, error: 'This room has expired.' }
  }
  if (needsTeamToExist(meta)) return { ok: false, status: 404, error: 'There is no such room.' }
  const byPass = authorizeByPass(roomId, meta, creds, false)
  if (byPass) return byPass
  if (meta?.passwordHash && !verifyAuthToken(roomId, creds.auth)) {
    return { ok: false, status: 401, error: 'Room password required.' }
  }
  if (!hasEditAcl(meta)) {
    return { ok: true }
  }
  const links = linkPolicyOf(meta)
  if (links === 'edit' && verifyEditSecret(creds.edit, meta.editSecret)) {
    return { ok: true }
  }
  if (links !== 'off' && verifyViewToken(roomId, creds.view, undefined, meta.linkEpoch)) {
    return { ok: true }
  }
  return {
    ok: false,
    status: 403,
    error: 'View or edit capability required for version history.',
  }
}

/**
 * @param {string} roomId
 * @param {SnapshotCredentials} creds
 * @returns {{ ok: true, member?: { id: string, name: string } } | { ok: false, status: number, error: string }}
 */
function authorizeSnapshotWrite (roomId, creds) {
  const meta = readRoomMeta(roomId)
  if (isRoomExpired(meta)) {
    return { ok: false, status: 410, error: 'This room has expired.' }
  }
  if (needsTeamToExist(meta)) return { ok: false, status: 404, error: 'There is no such room.' }
  const byPass = authorizeByPass(roomId, meta, creds, true)
  if (byPass) return byPass
  if (meta?.passwordHash && !verifyAuthToken(roomId, creds.auth)) {
    return { ok: false, status: 401, error: 'Room password required.' }
  }
  if (!hasEditAcl(meta)) {
    return { ok: true }
  }
  if (linkPolicyOf(meta) === 'edit' && verifyEditSecret(creds.edit, meta.editSecret)) {
    return { ok: true }
  }
  return {
    ok: false,
    status: 403,
    error: 'Edit capability required to modify checkpoints.',
  }
}

module.exports = {
  parseSnapshotCredentials,
  authorizeSnapshotRead,
  authorizeSnapshotWrite,
  snapshotAuthor,
}
