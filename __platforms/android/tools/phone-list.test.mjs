// The phone's exact list, written out. verify-build.mjs and the Gradle check derive the
// expected permissions and exported components from the device file and each
// capability.yml; this holds what they derive to a list a person has read, so a
// capability that gains a permission or exports a component changes a line here too.
import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { devicesDirIfPresent } from './devices-dir.mjs';
import { EXPECTED_COMPONENTS, isPersonal, permissionsFor } from './verify-lib.mjs';
import { androidCapabilities } from '../../../tools/device/androidCapabilities.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEVICES = devicesDirIfPresent();
// These tests pin the household's own device files; a clone without them skips.
const test = DEVICES ? nodeTest : (name) => nodeTest(name, { skip: 'no household device files' }, () => {});
const phone = DEVICES ? parse(readFileSync(join(DEVICES, 'phone.yml'), 'utf8')) : {};
const capabilities = Object.fromEntries(
  [...androidCapabilities()].map(([name, dir]) => [name, parse(readFileSync(join(root, '../..', dir, 'capability.yml'), 'utf8')) || {}]),
);

// tools/verify-build.mjs BASE_PERMISSIONS and PersonalBuild.BASE_PERMISSIONS.
const BASE = ['INTERNET', 'FOREGROUND_SERVICE', 'RECEIVE_BOOT_COMPLETED', 'WAKE_LOCK', 'POST_NOTIFICATIONS',
  'REQUEST_IGNORE_BATTERY_OPTIMIZATIONS', 'ACCESS_WIFI_STATE', 'ACCESS_NETWORK_STATE'];

test('the phone is a personal build that lists quick-input, car-actions, location, push-receiver, biometric and nfc-tap', () => {
  assert.equal(isPersonal(phone), true);
  assert.deepEqual(phone.capabilities, ['webview-host', 'volume', 'notifications', 'bookmarks', 'one-tap-actions', 'widgets',
    'media-service', 'android-auto', 'quick-input', 'car-actions', 'location', 'push-receiver', 'biometric', 'nfc-tap']);
});

test('the phone asks for exactly these twenty-seven permissions', () => {
  const names = new Set([...BASE.map((p) => `android.permission.${p}`), ...permissionsFor(phone, capabilities).map((p) => p.name),
    ...(phone.permissions || [])]);
  assert.deepEqual([...names].sort(), [
    // The trail (location): fine and coarse, "Allow all the time", activity transitions.
    'android.permission.ACCESS_BACKGROUND_LOCATION',
    'android.permission.ACCESS_COARSE_LOCATION',
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.ACCESS_WIFI_STATE',
    'android.permission.ACTIVITY_RECOGNITION',
    'android.permission.BLUETOOTH',
    'android.permission.BLUETOOTH_CONNECT',
    'android.permission.CAMERA',
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
    // Declared for "On my way" (a location foreground service from target 34); no such service yet.
    'android.permission.FOREGROUND_SERVICE_LOCATION',
    'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
    'android.permission.FOREGROUND_SERVICE_MICROPHONE',
    'android.permission.INTERNET',
    // One-tap actions: a game's shortcut ends another game's RetroArch first (GameLaunchActivity). A normal permission.
    'android.permission.KILL_BACKGROUND_PROCESSES',
    'android.permission.MODIFY_AUDIO_SETTINGS',
    // Stickers (nfc-tap): reading a tag's id when one is tapped (a normal permission).
    'android.permission.NFC',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.RECEIVE_BOOT_COMPLETED',
    'android.permission.RECORD_AUDIO',
    'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
    // One-tap actions: the emulator install screen hands a native emulator's APK to the system installer.
    'android.permission.REQUEST_INSTALL_PACKAGES',
    // Device trust (biometric): the platform BiometricPrompt for the biometric key (a normal permission).
    'android.permission.USE_BIOMETRIC',
    // The push link: approval requests and alarms over the lock screen (a special permission:
    // the person can revoke it, and the permission doctor asks for it back).
    'android.permission.USE_FULL_SCREEN_INTENT',
    // The push link: a push's vibration (a normal permission).
    'android.permission.VIBRATE',
    'android.permission.WAKE_LOCK',
  ]);
});

test('the push link adds five closed components (with the approval screens) and exports nothing', () => {
  assert.equal(capabilities['push-receiver'].exported, undefined);
  const own = Object.entries(EXPECTED_COMPONENTS).filter(([key]) => key.includes('.cap.pushreceiver.'));
  assert.deepEqual(own.map(([key, row]) => `${key} exported=${row.exported} permission=${row.permission}`).sort(), [
    'activity dev.daysidestation.dayside.cap.pushreceiver.shell.ApprovalActivity exported=false permission=null',
    'activity dev.daysidestation.dayside.cap.pushreceiver.shell.AttentionActivity exported=false permission=null',
    'activity dev.daysidestation.dayside.cap.pushreceiver.shell.TermsActivity exported=false permission=null',
    'receiver dev.daysidestation.dayside.cap.pushreceiver.shell.CarReplyReceiver exported=false permission=null',
    'receiver dev.daysidestation.dayside.cap.pushreceiver.shell.PushBootReceiver exported=false permission=null',
    'service dev.daysidestation.dayside.cap.pushreceiver.shell.PushLinkService exported=false permission=null',
  ]);
});

test('device trust adds one closed component, the prompt, and exports nothing', () => {
  assert.equal(capabilities.biometric.exported, undefined);
  const own = Object.entries(EXPECTED_COMPONENTS).filter(([key]) => key.includes('.cap.biometric.'));
  assert.deepEqual(own.map(([key, row]) => `${key} exported=${row.exported} permission=${row.permission}`), [
    'activity dev.daysidestation.dayside.cap.biometric.shell.ConfirmActivity exported=false permission=null',
  ]);
  assert.deepEqual(capabilities.biometric.permissions, ['android.permission.USE_BIOMETRIC']);
});

test('stickers and cards export only what Android\'s tag dispatch starts', () => {
  assert.deepEqual(capabilities['nfc-tap'].exported, ['dev.daysidestation.dayside.cap.nfctap.shell.TapActivity', 'dev.daysidestation.dayside.cap.nfctap.shell.CardTap']);
  const own = Object.entries(EXPECTED_COMPONENTS).filter(([key]) => key.includes('.cap.nfctap.'));
  assert.deepEqual(own.map(([key, row]) => `${key} exported=${row.exported} permission=${row.permission}`), [
    'activity dev.daysidestation.dayside.cap.nfctap.shell.TapActivity exported=true permission=null',
    'activity dev.daysidestation.dayside.cap.nfctap.shell.AdminActivity exported=false permission=null',
    'activity dev.daysidestation.dayside.cap.nfctap.shell.AssignmentActivity exported=false permission=null',
    'activity dev.daysidestation.dayside.cap.nfctap.shell.CardRegistrationActivity exported=false permission=null',
    'activity dev.daysidestation.dayside.cap.nfctap.shell.CardMenuActivity exported=false permission=null',
    'activity dev.daysidestation.dayside.cap.nfctap.shell.TagManagerActivity exported=false permission=null',
    'activity dev.daysidestation.dayside.cap.nfctap.shell.OtpActivity exported=false permission=null',
    'activity-alias dev.daysidestation.dayside.cap.nfctap.shell.CardTap exported=true permission=android.permission.DISPATCH_NFC_MESSAGE',
  ]);
  assert.deepEqual(capabilities['nfc-tap'].permissions, ['android.permission.NFC']);
  assert.deepEqual(capabilities['nfc-tap'].specialPermissions.map((p) => p.check), ['nfcOn']);
});

test('the lock setting for stickers is on the device file, allow by default', () => {
  assert.equal(phone.defaults['nfc.whenLocked'], 'allow');
});

test('a photo is taken by the meal camera or the system camera app, so the phone asks for no storage permission', () => {
  const names = permissionsFor(phone, capabilities).map((p) => p.name);
  for (const p of ['READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE', 'READ_MEDIA_IMAGES', 'ACCESS_MEDIA_LOCATION']) {
    assert.equal(names.includes(`android.permission.${p}`), false, p);
  }
  // Of the phone's capabilities, location alone brings a location permission.
  for (const name of phone.capabilities) {
    if (name === 'location') continue;
    const own = (capabilities[name].permissions || []).map((p) => (typeof p === 'string' ? p : p.name));
    assert.equal(own.some((p) => /LOCATION/.test(p)), false, name);
  }
  assert.deepEqual(capabilities['quick-input'].permissions, ['android.permission.RECORD_AUDIO', 'android.permission.CAMERA',
    'android.permission.FOREGROUND_SERVICE_MICROPHONE', 'android.permission.ACCESS_NETWORK_STATE']);
});

test('another app can reach exactly these fifteen components of the phone build', () => {
  const exported = ['dev.daysidestation.dayside.shell.BootReceiver', ...phone.capabilities.flatMap((name) => capabilities[name]?.exported || [])];
  assert.deepEqual(exported.sort(), [
    'androidx.media3.session.MediaButtonReceiver',
    'dev.daysidestation.dayside.cap.caractions.shell.CarHostGateService',
    'dev.daysidestation.dayside.cap.mediaservice.shell.DaysideMediaService',
    'dev.daysidestation.dayside.cap.nfctap.shell.CardTap',
    'dev.daysidestation.dayside.cap.nfctap.shell.TapActivity',
    'dev.daysidestation.dayside.cap.notifications.shell.LinkActivity',
    'dev.daysidestation.dayside.cap.onetap.shell.ActionTileService$Tile1',
    'dev.daysidestation.dayside.cap.onetap.shell.ActionTileService$Tile2',
    'dev.daysidestation.dayside.cap.onetap.shell.ActionTileService$Tile3',
    'dev.daysidestation.dayside.cap.onetap.shell.ActionTileService$Tile4',
    'dev.daysidestation.dayside.cap.quickinput.shell.ShareActivity',
    'dev.daysidestation.dayside.cap.webviewhost.shell.KioskActivity',
    'dev.daysidestation.dayside.cap.widgets.shell.ButtonWidgetConfigActivity',
    'dev.daysidestation.dayside.cap.widgets.shell.PhoneHomeActivity',
    'dev.daysidestation.dayside.shell.BootReceiver',
  ]);
});

test('the widget chooser is exported and Freematics setup is private', () => {
  assert.deepEqual(capabilities.widgets.exported, ['dev.daysidestation.dayside.cap.widgets.shell.PhoneHomeActivity', 'dev.daysidestation.dayside.cap.widgets.shell.ButtonWidgetConfigActivity']);
  assert.deepEqual(capabilities.widgets.permissions, [
    { name: 'android.permission.BLUETOOTH', maxSdkVersion: 30 },
    'android.permission.BLUETOOTH_CONNECT',
  ]);
  const own = Object.entries(EXPECTED_COMPONENTS).filter(([key]) => key.includes('.cap.widgets.'));
  assert.deepEqual(own.map(([key, row]) => `${key} exported=${row.exported} permission=${row.permission}`).sort(), [
    'activity dev.daysidestation.dayside.cap.widgets.shell.ButtonWidgetConfigActivity exported=true permission=null',
    'activity dev.daysidestation.dayside.cap.widgets.shell.FleetMemberActivity exported=false permission=null',
    'activity dev.daysidestation.dayside.cap.widgets.shell.FreematicsActivity exported=false permission=null',
    'activity dev.daysidestation.dayside.cap.widgets.shell.PhoneHomeActivity exported=true permission=null',
    'receiver dev.daysidestation.dayside.cap.widgets.shell.ButtonWidgetProvider exported=false permission=null',
    'service dev.daysidestation.dayside.cap.widgets.shell.TelemetryJob exported=false permission=android.permission.BIND_JOB_SERVICE',
  ]);
});

test('quick-input exports only the share sheet entry: a capture starts inside the app or not at all', () => {
  assert.deepEqual(capabilities['quick-input'].exported, ['dev.daysidestation.dayside.cap.quickinput.shell.ShareActivity']);
  const own = Object.entries(EXPECTED_COMPONENTS).filter(([key]) => key.includes('.cap.quickinput.'));
  assert.deepEqual(own.map(([key]) => key).sort(), [
    'activity dev.daysidestation.dayside.cap.quickinput.shell.CaptureStatusActivity',
    'activity dev.daysidestation.dayside.cap.quickinput.shell.MealCameraActivity',
    'activity dev.daysidestation.dayside.cap.quickinput.shell.PhotoCaptureActivity',
    'activity dev.daysidestation.dayside.cap.quickinput.shell.RecordActivity',
    'activity dev.daysidestation.dayside.cap.quickinput.shell.ShareActivity',
    'activity dev.daysidestation.dayside.cap.quickinput.shell.TextInputActivity',
    'provider dev.daysidestation.dayside.cap.quickinput.shell.InputFileProvider',
    'service dev.daysidestation.dayside.cap.quickinput.shell.MemoRecorderService',
    'service dev.daysidestation.dayside.cap.quickinput.shell.UploadJob',
  ]);
  for (const [key, row] of own) {
    // The share sheet starts ShareActivity for another app; it sends nothing until the owner taps a target.
    assert.equal(row.exported, key.endsWith('.ShareActivity'), key);
    // The job service is bound only by the system's job scheduler, which holds BIND_JOB_SERVICE.
    assert.equal(row.permission, key.endsWith('.UploadJob') ? 'android.permission.BIND_JOB_SERVICE' : null, key);
  }
});

test('the phone keeps one fallback share destination; live targets come from the backend', () => {
  const lines = Object.entries(phone.defaults).filter(([k]) => k.startsWith('input.dest.')).map(([, v]) => v);
  const shares = lines.filter((v) => /^share(-|\|)/.test(v));
  assert.equal(shares.length, 1, 'no static per-screen share line: the sheet reads the live list');
  assert.match(shares[0], /^share\|[^|]+\|text\|\/api\/v1\/share\/text$/);
});

test('the phone enables Call prompts and keeps general web capture off', () => {
  assert.equal(phone.defaults['webview.callPermissions'], true);
  assert.equal(phone.defaults['webview.allowMic'], false);
  assert.equal(phone.defaults['webview.allowCamera'], false);
  assert.equal(phone.defaults['webview.showWhenLocked'], false);
});

test('Feed is gone from the phone: no bookmark, action, shortcut, tile or widget button names it', () => {
  for (const [key, value] of Object.entries(phone.defaults)) {
    if (!/^(bookmarks|actions|widgets)\./.test(key)) continue;
    assert.equal(/\bfeed\b/i.test(String(value)), false, key);
  }
});

test('phone input labels distinguish destination and input method', () => {
  assert.equal(phone.defaults['actions.1'], 'journal|Journal voice|notebook|input:voice:journal');
  assert.equal(phone.defaults['actions.2'], 'meal|Meal voice|fork|input:voice:meal');
  assert.equal(phone.defaults['actions.3'], 'meal-photo|Meal photo|camera|input:photo:meal-photo');
  assert.equal(phone.defaults['actions.4'], 'journal-note|Journal text|notebook|input:text:journal-note');
  assert.equal(phone.defaults['actions.5'], 'meal-note|Meal text|fork|input:text:meal-note');
  assert.equal(Object.values(phone.defaults).some((v) => /New memo/.test(String(v))), false);
});

test('"On my way" is still a placeholder action: no location foreground service is declared', () => {
  assert.equal(phone.defaults['actions.8'], 'omw|On my way|bolt|location:share');
  assert.equal(Object.values(EXPECTED_COMPONENTS).some((row) => (row.foregroundServiceType || []).includes('location')), false);
});

test('the trail adds five closed components and Play services one, and exports nothing', () => {
  assert.equal(capabilities.location.exported, undefined);
  assert.deepEqual(capabilities.location.libraryComponents, ['activity com.google.android.gms.common.api.GoogleApiActivity']);
  const own = Object.entries(EXPECTED_COMPONENTS).filter(([key]) => key.includes('.cap.location.') || key.includes(' com.google.android.gms.'));
  assert.deepEqual(own.map(([key, row]) => `${key} exported=${row.exported} permission=${row.permission}`).sort(), [
    'activity com.google.android.gms.common.api.GoogleApiActivity exported=false permission=null',
    'receiver dev.daysidestation.dayside.cap.location.shell.ActivityReceiver exported=false permission=null',
    'receiver dev.daysidestation.dayside.cap.location.shell.FixReceiver exported=false permission=null',
    'receiver dev.daysidestation.dayside.cap.location.shell.GeofenceReceiver exported=false permission=null',
    'receiver dev.daysidestation.dayside.cap.location.shell.RestoreReceiver exported=false permission=null',
    'service dev.daysidestation.dayside.cap.location.shell.LocationUploadJob exported=false permission=android.permission.BIND_JOB_SERVICE',
  ]);
});

test('the car screen added one exported gate, its closed car service, three closed components of the library, and no permission to the list', () => {
  // Android Auto binds the gate; the library's service behind it is not exported.
  assert.deepEqual(capabilities['car-actions'].exported, ['dev.daysidestation.dayside.cap.caractions.shell.CarHostGateService']);
  // The car's microphone: the permission quick-input already brings, so the twelve stay twelve.
  assert.deepEqual(capabilities['car-actions'].permissions, ['android.permission.RECORD_AUDIO']);
  assert.ok(capabilities['quick-input'].permissions.includes('android.permission.RECORD_AUDIO'));
  const own = Object.entries(EXPECTED_COMPONENTS).filter(([key]) => key.includes('.cap.caractions.') || key.includes(' androidx.car.app.'));
  assert.deepEqual(own.map(([key, row]) => `${key} exported=${row.exported} permission=${row.permission}`).sort(), [
    'activity androidx.car.app.CarAppPermissionActivity exported=false permission=null',
    'receiver androidx.car.app.notification.CarAppNotificationBroadcastReceiver exported=false permission=null',
    'service androidx.car.app.CarAppMetadataHolderService exported=false permission=null',
    'service dev.daysidestation.dayside.cap.caractions.shell.CarHostGateService exported=true permission=null',
    'service dev.daysidestation.dayside.cap.caractions.shell.DaysideCarAppService exported=false permission=null',
  ]);
  // Android Auto's own host is pinned on the first connection; nothing is pinned in the file.
  assert.equal(phone.defaults['car.hostPins'], '');
  // The journal voice memo (recorded through the car's microphone) and "On my way".
  assert.equal(phone.defaults['car.actions'], 'journal,omw');
  assert.ok(capabilities['car-actions'].requires.includes('quick-input'));
});

test('a pinned media shortcut is recorded through one closed receiver, a game shortcut lands on one closed activity, and one-tap-actions exports only its tiles', () => {
  const own = Object.entries(EXPECTED_COMPONENTS).filter(([key]) => key.includes('.cap.onetap.'));
  assert.deepEqual(own.filter(([, row]) => !row.exported).map(([key, row]) => `${key} permission=${row.permission}`),
    ['receiver dev.daysidestation.dayside.cap.onetap.shell.PinResultReceiver permission=null',
      'activity dev.daysidestation.dayside.cap.onetap.shell.GameLaunchActivity permission=null',
      'activity dev.daysidestation.dayside.cap.onetap.shell.EmulatorInstallActivity permission=null']);
  assert.equal(own.filter(([, row]) => row.exported).length, 4);
});

test('playing with no window adds one service of media-service, not exported, and no permission', () => {
  assert.deepEqual(capabilities['media-service'].exported, ['dev.daysidestation.dayside.cap.mediaservice.shell.DaysideMediaService',
    'androidx.media3.session.MediaButtonReceiver']);
  assert.deepEqual(capabilities['media-service'].permissions, ['android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
    'android.permission.FOREGROUND_SERVICE_DATA_SYNC', 'android.permission.ACCESS_NETWORK_STATE']);
  const own = Object.entries(EXPECTED_COMPONENTS).filter(([key]) => key.includes('.cap.mediaservice.'));
  assert.deepEqual(own.map(([key, row]) => `${key} exported=${row.exported} permission=${row.permission}`).sort(), [
    'activity dev.daysidestation.dayside.cap.mediaservice.shell.BrowseActivity exported=false permission=null',
    'activity dev.daysidestation.dayside.cap.mediaservice.shell.DownloadsActivity exported=false permission=null',
    'activity dev.daysidestation.dayside.cap.mediaservice.shell.NowPlayingActivity exported=false permission=null',
    'activity dev.daysidestation.dayside.cap.mediaservice.shell.PlayActivity exported=false permission=null',
    'service dev.daysidestation.dayside.cap.mediaservice.shell.DaysideMediaService exported=true permission=null',
    'service dev.daysidestation.dayside.cap.mediaservice.shell.KeepJob exported=false permission=android.permission.BIND_JOB_SERVICE',
    'service dev.daysidestation.dayside.cap.mediaservice.shell.KeepService exported=false permission=null',
    'service dev.daysidestation.dayside.cap.mediaservice.shell.PlayActionService exported=false permission=null',
    'service dev.daysidestation.dayside.cap.mediaservice.shell.RemoteControlService exported=false permission=null',
    'service dev.daysidestation.dayside.cap.mediaservice.shell.SpeakerStartService exported=false permission=null',
  ]);
  assert.deepEqual(EXPECTED_COMPONENTS['service dev.daysidestation.dayside.cap.mediaservice.shell.RemoteControlService'].foregroundServiceType,
    ['mediaPlayback']);
  assert.deepEqual(EXPECTED_COMPONENTS['service dev.daysidestation.dayside.cap.mediaservice.shell.PlayActionService'].foregroundServiceType,
    ['mediaPlayback']);
  assert.deepEqual(EXPECTED_COMPONENTS['service dev.daysidestation.dayside.cap.mediaservice.shell.KeepService'].foregroundServiceType,
    ['dataSync']);
  // Media3's PlatformScheduler is not used (its job starts a foreground service from the background).
  assert.equal(EXPECTED_COMPONENTS['service androidx.media3.exoplayer.scheduler.PlatformScheduler$PlatformSchedulerService'], undefined);
});

test('the setup screen has direct destinations for Home and Lifelog', () => {
  const entries = Object.entries(phone.defaults);
  const byPrefix = (prefix) => entries.filter(([key]) => key.startsWith(prefix)).map(([, value]) => value);
  const bookmarks = Object.fromEntries(byPrefix('bookmarks.').map(row => {
    const [id, , , path] = row.split('|');
    return [id, path];
  }));
  // A phone's file may still say /media: the station answers it with /library.
  assert.match(bookmarks.media, /^\/(library|media)$/);
  assert.deepEqual(bookmarks, {media: bookmarks.media, call: '/call', health: '/health', home: '/home', lifelog: '/life/log', showrunner: '/showrunner'});
  const actions = Object.fromEntries(byPrefix('actions.').filter(row => row.includes('|')).map(row => {
    const [id, , , target] = row.split('|');
    return [id, target];
  }));
  for (const id of Object.keys(bookmarks)) assert.equal(actions[id], 'bookmark:' + id);
  for (const [id, target] of Object.entries({
    journal: 'input:voice:journal', 'journal-note': 'input:text:journal-note',
    meal: 'input:voice:meal', 'meal-note': 'input:text:meal-note', 'meal-photo': 'input:photo:meal-photo',
    'capture-status': 'input:status',
  })) assert.equal(actions[id], target);
});

test('launcher setup reports callback confirmation and keeps installed shortcut IDs', () => {
  const read = (path) => readFileSync(join(root, '../../__capabilities', path), 'utf8');
  const home = read('widgets/android/widgets/shell/src/main/java/dev/daysidestation/dayside/cap/widgets/shell/PhoneHomeActivity.java');
  const provider = read('widgets/android/widgets/shell/src/main/java/dev/daysidestation/dayside/cap/widgets/shell/ButtonWidgetProvider.java');
  const actions = read('one-tap-actions/android/one-tap-actions/payload/src/main/java/dev/daysidestation/dayside/cap/onetap/AndroidSurfaces.java');
  const plan = read('one-tap-actions/android/one-tap-actions/payload/src/main/java/dev/daysidestation/dayside/cap/onetap/SurfacePlan.java');
  assert.match(home, /"bookmark-" \+ id/);
  assert.match(plan, /PIN_PREFIX = "pin-"/);
  assert.match(actions, /info\(action, uri, SurfacePlan\.pinId\(action\)\), confirm/);
  assert.match(home, /requestPinShortcut\(shortcut,.*getIntentSender\(\)/s);
  assert.match(provider, /SHORTCUT_PIN_ACTION\.equals\(intent\.getAction\(\)\)/);
  assert.match(home, /LauncherCaptureShortcut\.issue\(this, action\.optString\("id"\)\)/);
  assert.match(home, /dayside:\/\/bookmark\//);
  assert.match(home, /Confirm in Android/);
  assert.match(home, /Android did not confirm placement/);
});
