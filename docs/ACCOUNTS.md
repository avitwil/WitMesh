# Accounts and model providers

How WitMesh connects to each model provider, and why it is done that way. [עברית](ACCOUNTS.he.md)

WitMesh itself is free and bills nothing. Every model it uses runs on an account you connect on the device.

## Two rules that hold for every provider

1. **Keys and sign-ins never move between devices.** An API key or an access grant is encrypted on the device it was
   entered on, with a key that exists only on that device (`core/vault.mjs`). No request from another device, and no
   request from a WitBox server, can read it. Each device connects its own account.
2. **WitMesh does not handle a provider's password.** Where a provider offers a sign-in, it happens on the provider's
   own page or inside the provider's own program. WitMesh never shows a login form of a provider and never sees the
   password.

## The four ways to connect

| Way | What happens | Where it works |
|---|---|---|
| A subscription, through the vendor's official program | WitMesh starts the vendor's own command-line program, installed by you, and talks to it. You sign in inside that program | Computer |
| Sign-in on the provider's page | The system browser opens the provider's own sign-in page; the provider gives WitMesh an access grant | Computer and phone |
| API key | You paste a key from the provider's console; use is billed by that provider | Computer and phone |
| Local model | A model server on your own machine or network; no key and no bill | Computer; a phone by network address |

## Anthropic (Claude)

Anthropic does not allow a developer to offer a sign-in to a Claude account inside their own application. What is
allowed is that the user signs in themself in the official Claude Code. WitMesh is built accordingly:

- **WitMesh shows no sign-in to a Claude account of its own**, and it never reads, stores or forwards the account's
  credentials. It does not open Claude Code's files. The only thing it asks Claude Code is whether it is signed in
  (`claude auth status`).
- **"Claude account (through Claude Code)"** runs the official Claude Code that you installed on the computer, as it
  is, with no change to it and with none of its sign-in methods limited. You sign in inside Claude Code itself.
- Claude Code is not bundled with WitMesh; you install it from its official site.
- In these runs Claude Code's built-in tools are off. Claude asks for WitMesh's tools through a local MCP server of
  that run, so every action passes WitMesh's permissions and approvals.
- **An API key** from the Anthropic console is the other option, billed per use.
- **On a phone** Claude Code does not run. Claude is connected by an API key, or the phone is linked to a WitBox
  server and the work is done there, by the server's own providers.

Anthropic's published rules (code.claude.com/docs/en/legal-and-compliance) do not mention a program that starts
Claude Code as a child process. WitMesh keeps to what they do say: no sign-in of its own, no handling of credentials,
no change to Claude Code.

## OpenAI (ChatGPT)

Three options:

- **ChatGPT plan** (computer and phone). OpenAI publishes a route for open-source apps that run on the user's own
  device to use the user's ChatGPT plan. WitMesh follows it (`core/engine/siwc.mjs`):
  - "Continue with ChatGPT" opens OpenAI's sign-in page in the device's own browser. WitMesh shows no sign-in of its
    own and never sees the password.
  - The exchange is OAuth with PKCE, as a public client; OpenAI registers the installation during the first sign-in.
    The answer comes back to an address on the device itself (`127.0.0.1`).
  - The access grant is stored encrypted on this device only. It is not sent to another device or to a WitBox server.
  - Requests go straight from the device to OpenAI's API, with nothing stored at OpenAI on WitMesh's request
    (`store: false`).
  - The interface says "Using ChatGPT plan" and links to ChatGPT's own usage settings, where you set WitMesh's limit
    and can disconnect it. Disconnecting in WitMesh revokes the grant at OpenAI.
  - OpenAI's page describes this route as for open-source, locally run apps; paid or remotely hosted apps need a
    separate arrangement with OpenAI. WitMesh is free, open source and runs only on your device. The page does not
    mention phones; on Android the same flow is used, with the phone's browser and an address on the phone itself.
  - Status: built to OpenAI's published description and tested against a stand-in server. It has not yet been tried
    with a real ChatGPT account, and the button carries the required wording without OpenAI's logo file.
- **ChatGPT through Codex CLI** (computer). WitMesh starts OpenAI's official Codex CLI, unmodified; you sign in inside
  it, in a terminal window WitMesh opens for that. WitMesh does not read its credential files.
- **An API key** from the OpenAI platform, billed per use.

## xAI (Grok)

- **Grok through Grok Build** (computer): xAI's official command-line program, unmodified, with your SuperGrok or
  X Premium+ subscription; the sign-in is the program's own.
- **An API key** from the xAI console. xAI has no sign-in programme for other developers' apps, so on a phone Grok is
  connected by an API key.

## Google

- **Gemini by API key** (Google AI Studio).
- **Google Antigravity** (computer, experimental): Google's official Antigravity command-line program, unmodified,
  with its own sign-in. Google has suspended accounts over other programs using the Antigravity sign-in. WitMesh
  therefore connects it only after you read that warning and accept the risk explicitly, records when you accepted,
  and points to the Gemini API key as the safer way.

## Everything else

OpenRouter, DeepSeek, Mistral, Groq, Together AI, Fireworks AI, NVIDIA NIM, Hugging Face, Moonshot / Kimi, Z.AI / GLM,
MiniMax, Alibaba / DashScope and Ollama Cloud are connected by an API key from the provider. "Custom endpoint" takes
any address that speaks the OpenAI (Chat Completions or Responses) or the Anthropic Messages protocol.

## Local models

Ollama and LM Studio on the computer itself or on your home network: no key, no bill, and nothing leaves your network.
A phone can use such a server by its address.

## Local tasks

A conversation or a scheduled task can be marked local. Before it is sent to a cloud model or to another device,
WitMesh asks.

## On a phone, in short

| Provider | On a phone |
|---|---|
| OpenAI | ChatGPT plan sign-in, or an API key |
| Anthropic | An API key |
| xAI, Google Gemini and the others | An API key |
| Local model | By the address of a model server on your network |
| Claude Code, Codex CLI, Grok Build, Antigravity | Only through a linked WitBox server, which runs them and does the work |

WitMesh is an independent project and is not affiliated with any of these providers. Each provider's own terms apply
to your account with it.
