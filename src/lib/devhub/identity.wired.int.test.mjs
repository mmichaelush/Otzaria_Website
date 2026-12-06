// חיבור identity.js (#328) ל-getGithubIdentity (#324) מול MongoDB אמיתי.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

let server, mongoose, User, getViewerGithubIdentity
before(async () => {
  const { MongoMemoryServer } = await import('mongodb-memory-server-core')
  server = await MongoMemoryServer.create()
  process.env.MONGODB_URI = server.getUri('identity_test')
  ;({ default: mongoose } = await import('mongoose'))
  ;({ default: User } = await import('../../models/User.js'))
  ;({ getViewerGithubIdentity } = await import('./identity.js'))
})
after(async () => { await mongoose?.disconnect(); await server?.stop() })

test('משתמש מקושר מקבל זהות, משתמש לא מקושר מקבל null', async () => {
  // הקריאה הראשונה מחברת דרך connectDB של האתר
  assert.equal(await getViewerGithubIdentity({ id: '000000000000000000000000' }), null)
  const linked = await User.create({ name: 'a', email: 'a@example.test', password: 'x'.repeat(12), githubId: 7, githubLogin: 'dev-a' })
  const plain = await User.create({ name: 'b', email: 'b@example.test', password: 'x'.repeat(12) })
  assert.deepEqual(await getViewerGithubIdentity({ id: String(linked._id) }), { id: 7, login: 'dev-a' })
  assert.equal(await getViewerGithubIdentity({ id: String(plain._id) }), null)
  assert.equal(await getViewerGithubIdentity(null), null)
})
