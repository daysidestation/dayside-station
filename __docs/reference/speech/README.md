# Speech (the household voice)

The `speech` capability turns a line of text into a spoken clip that any
screen can play. It exists because some screens have no voice of their own:
the school Portal's WebView has no `speechSynthesis`, and the device has no
text-to-speech engine. The server makes each line once, keeps it, and serves
it as an mp3.

## Using it

- **Browser:** `speak(text, {delayMs})` from `__capabilities/speech/browser/public.js`
  plays the clip and falls back to the device's own voice when the server
  has none. A newer line stops the older one. `stopSpeaking()` stops it (call
  it before opening a microphone). School's `speak()` / `hush()`
  (`Programs/shared/useProgramKeys.js`) wrap these at the panel's master
  volume; a scan ceremony with `say` is spoken just after its tone.
- **HTTP:** `GET /api/v1/speech/clip?text=…` → `audio/mpeg`, cached as
  immutable. `X-Speech-Cache: hit|miss`. 400 for an empty or over-long line
  (300 characters), 503 when no voice is configured or the provider fails.

## Limits

- **Money (hard stop):** each provider account has a dollar budget per day
  and per month (`budgets:` in config; default $0.50/day and $5/month per
  account). Before a new line is made its estimated cost (the provider's
  published per-character rate, the dearest rate when the model or engine is
  unknown) is checked against that account's spend this household day and
  month; a line that would cross either limit is refused
  (`speech.budget.exhausted`, 503) and kept clips keep playing. Crossing 80%
  logs `speech.budget.nearly-spent` once. Spend is kept in
  `data/household/speech/spend.yml`, so a restart never resets it; if that
  file cannot be read, no new line is made (`speech.budget.unreadable`).
  A budget of 0 means "kept clips only".
- **Spend:** kept clips are free; at most 120 *new* lines are made in any
  rolling hour (`speech.clip.over-budget`), and after a provider failure no
  new line is tried for 30 s (`speech.clip.backing-off`). Both answer 503 at
  once; kept clips keep playing.
- **Lateness:** the browser abandons a clip that has not started playing
  within 8 s (a voice arriving after its banner cleared is worse than none).
- **Microphones:** `stopSpeaking()` also cancels a line still waiting to start
  (a ceremony speaks 600 ms after its tone), so a mic opened in that window
  never records the voice.

## Configuration

`data/household/speech/config.yml` (boot-cached; restart to apply):

```yaml
enabled: true
provider: openai          # openai | polly
voice: nova               # the provider's own voice name
style: Speak warmly and slowly, for a young child.   # OpenAI only
openai: { model: gpt-4o-mini-tts }                   # optional
polly: { region: us-west-2, engine: neural }         # optional
budgets:                  # USD, per provider account; defaults 0.50 / 5
  openai: { daily_usd: 0.50, monthly_usd: 5 }
  polly:  { daily_usd: 0.50, monthly_usd: 5 }
```

### A language on its own provider

A profile may name its own `provider`, for example Korean through Polly
while English stays on OpenAI:

```yaml
provider: openai
voice: nova
profiles:
  ko: { provider: polly, voice: Seoyeon }   # voice optional; Polly's Korean default is Seoyeon
polly: { engine: neural }
budgets:
  openai: { daily_usd: 0.50, monthly_usd: 5 }
  polly:  { daily_usd: 0.50, monthly_usd: 5 }
```

That language's clips are made, kept and charged on that provider's
account and budget. After a failure, only that provider backs off for 30 s;
the other language keeps getting new clips. The 120-new-lines-an-hour cap is
shared. `speech.enabled` lists the extra route (`routes: { ko: … }`).

If the profile's provider cannot be built (missing credentials, unknown
name), speech still starts: the language falls back to the primary provider
with that provider's default for it (on OpenAI, the main voice told to speak
naturally in Korean) and `speech.profile.fallback` logs `{ lang, provider,
reason }`.

Absent or `enabled: false`: the route answers 503 and screens use their own
voice. Changing `voice`, `style`, provider or model makes new clips; old ones
stay on disk, unused.

### OpenAI

Uses the app's `OPENAI_API_KEY` through `OpenAITTSAdapter`
(`__backend/src/1_adapters/ai/`). Every synthesis writes an `openai.usage`
row (`endpoint: /audio/speech`, priced per character, an estimate).

### Amazon Polly

Credentials are the secrets `AWS_POLLY_ACCESS_KEY_ID` and
`AWS_POLLY_SECRET_ACCESS_KEY`. Without both, `provider: polly` leaves speech
off (`speech.disabled reason=polly-not-configured`). Requests are signed with
SigV4 in the adapter; the AWS SDK is not used. Good voices for a young
listener: `Ivy` (child, en-US), `Kevin` (child, en-US), `Joanna`.

Also set a provider-side backstop: an AWS Budget on the Polly service with an
alert (and, if wanted, a budget action that attaches a deny policy to this
user). For OpenAI, a project budget/usage limit on the key's project. The
app's budget is the first stop; these catch anything outside it.

Give it an IAM user of its own with exactly this policy and nothing else:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "SpeakOnly",
      "Effect": "Allow",
      "Action": "polly:SynthesizeSpeech",
      "Resource": "*"
    }
  ]
}
```

`SynthesizeSpeech` has no resource-level scoping, so `Resource` is `*`; the
single action is the limit. No lexicons, no `StartSpeechSynthesisTask`, no S3.

## Where clips are kept

`<media>/speech/clips/<2 hex>/<sha256>.mp3`, one per (provider and model,
voice, style, text). Safe to delete; they are remade on demand.

## Layers

| Layer | Holds |
|---|---|
| `domain/` | `SpokenLine` (normalized, ≤300 chars), `VoiceProfile` (opaque voice/style), `SpokenClip` |
| `domain/` (cont.) | `SpeechBudget` (daily/monthly USD limits, 80% warning) |
| `application/` | ports `ISpeechSynthesisGateway` (`account`, `estimateCostUsd`), `ISpokenClipRepository`, `ISpeechSpendLedger`; use case `GetSpokenClip` (cache, one synthesis per line in flight, budget before spend, save failure still answers) |
| `api/` | `speechRouter` |
| `adapters/` | `openai/OpenAISpeechGateway`, `polly/PollySpeechGateway` + `sigv4` (each with its published rate), `FileSpokenClipRepository`, `YamlSpeechSpendLedger` |

`vendorNeutral.test.mjs` fails if a provider, transport or storage detail
reaches `domain/`, `application/` or `api/`.

## Logs

`speech.enabled` / `speech.disabled` / `speech.profile.fallback` (boot), `speech.clip.served`
(`chars`, `fromCache`, `bytes`, `ms`), `speech.clip.failed`,
`speech.clip.save-failed`, `speech.clip.store-unreadable`, `speech.budget.exhausted`, `speech.budget.nearly-spent`, `speech.budget.unreadable`, `speech.budget.record-failed`; browser
`speech.spoken` (`outcome: played|device|silent`) and `speech.unavailable`.
