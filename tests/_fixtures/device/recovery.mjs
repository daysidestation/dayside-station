import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { android } from '../../../tools/device/adapters/android.mjs'
import { discover } from '../../../tools/device/discover.mjs'
import { readDevice } from '../../../tools/device/inventoryReader.mjs'
import { resolve } from '../../../tools/device/resolve.mjs'

export async function recoveryProbe(scenario) {
  if (!['interrupted-rotation', 'application-policy'].includes(scenario)) throw new Error('Unknown recovery scenario')
  const stage = await mkdtemp(join(tmpdir(), 'android-recovery-'))
  try {
    await writeFile(join(stage, 'desk.yml'), JSON.stringify({
      id: 'desk', package: 'org.example.desk', profiles: ['screen-host/terminal'],
    }))
    const manifest = resolve(readDevice('desk', { androidDir: stage }), discover(process.cwd(), 'android'), new Map(), [])
    await android.generate(manifest, stage)
    const suite = 'dev.daysidestation.dayside.shell.PayloadStoreTest'
    const env = { ...process.env, DAYSIDE_ANDROID_DEVICES: join(stage, 'devices') }
    delete env.DAYSIDE_ANDROID_TOKENS
    delete env.DAYSIDE_BASE_PATH
    const run = promisify(execFile)
    const gradle = (...tasks) => run('bash', ['gradlew', '--offline', '-PdeviceRegistration=' + join(stage, 'registration.json'),
      ...tasks], { cwd: '__platforms/android', env })
    let test = 'interruptedRotation'
    if (scenario === 'application-policy') {
      // Use the same APK signer and graph. Only the test stage's generated
      // application attribute changes before AGP merges the second manifest.
      const apk = await android.compile(stage)
      const signer = join(env.ANDROID_HOME || env.ANDROID_SDK_ROOT, 'build-tools/34.0.0/apksigner')
      const { stdout } = await run(signer, ['verify', '--print-certs-pem', apk])
      const assets = join(stage, 'build/shell/generated')
      const proof = join(assets, 'proofs/deskDebug/payload-baked.proof')
      const fragment = join(assets, 'manifests/desk/AndroidManifest.xml')
      const original = await readFile(fragment, 'utf8')
      if (!original.includes('android:usesCleartextTraffic="false"')) throw new Error('Missing fixture policy')
      env.TEST_SHELL_CERTIFICATE = stdout.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/)[0]
      env.TEST_SHELL_PROOF = await readFile(proof, 'utf8')
      await writeFile(fragment, original.replace('android:usesCleartextTraffic="false"', 'android:usesCleartextTraffic="true"'))
      await gradle(':shell:signDeskDebugPayload', '-x', ':shell:generateDeskManifest')
      env.TEST_PAYLOAD_PROOF = await readFile(proof, 'utf8')
      test = 'applicationPolicy'
    }
    await gradle(':shell:testDeskDebugUnitTest', '--tests', suite + '.' + test)
    const xml = await readFile(join(stage, 'build/shell/test-results/testDeskDebugUnitTest/TEST-' + suite + '.xml'), 'utf8')
    return JSON.parse(/RECOVERY_RESULT=(\{[^\n]+\})/.exec(xml)[1])
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
