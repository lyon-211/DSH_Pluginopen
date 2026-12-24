# dsh-chat-pictures

**Inline, editorial-style pictures for DeepSeek Harness Chat.**

`dsh-chat-pictures` gives the built-in **Chat** preset a `show_pictures` tool. When a picture helps an answer, the assistant can find a real image on the web or create a new one, then place it directly in the conversation between paragraphs — a full-width, rounded figure with a quiet source credit and a click-to-enlarge preview. It is designed to read like an illustration in an article, not like a tool card.

> **Status:** experimental, version 0.1.0. Targets DeepSeek Harness `0.3.0-rc.3`. The plugin uses DSH's agent-preset and conversation-node extension points, so review compatibility notes before upgrading DSH. Image search relies on third-party public endpoints; AI generation requires a configured image provider.

## Highlights

- **Chat mode only.** `show_pictures` is registered inside the built-in `chat` preset. Standard, PTC, Minimal, and Cordis presets neither advertise the tool nor render picture nodes.
- **Pictures in the prose, not in a tool tray.** A dedicated `chat-picture` conversation node is placed at the Turn level (`groupTree: 'turn'`), outside the collapsible "tools called" process disclosure. It sits between the assistant's lead-in and follow-up text without user interaction.
- **Editorial figure treatment.** Borderless, rounded-corner image blocks sized to their own aspect ratio; tall portraits are centered at a sensible height instead of being letterboxed. A small source-domain credit sits at the lower-left over a theme-aware scrim.
- **Lightbox.** Clicking a picture opens an authorized full-screen preview; Escape, mask click, or the close button dismisses it and returns focus to the picture. The preview shows the title and a source link, or an AI-generated label.
- **Cost-aware source routing.** Real-world subjects prefer free web image search. AI generation is used only for explicit creative requests, when a style is supplied, or when search returns nothing usable. Explicit `search` / `generate` choices never silently switch.
- **Images API generation without a CLI.** The documented generation path is a direct HTTP call compatible with the common Images API shape. Adopters connect their own endpoint, model, and key; no CLI is required for this path, and no specific image-generation vendor is recommended.
- **Durable by design.** Pictures are committed to DSH's attachment store and referenced from the persisted `tool/result` metadata. History survives reload and fork; the browser does not persist image URLs.
- **Model-visible output stays small.** The model receives a short text confirmation and source list, not image pixels. This keeps text-only models working and avoids extra vision-token costs.

## How it works

```
show_pictures
  ├─ real-world subject ──────────────> web image search   (free, first choice)
  │                                     Baidu Images → Bing Images fallback
  └─ original / creative / search miss ─> image generation  (adopter-configured, may cost)
                                         direct HTTP Images API
```

### Inline rendering path

DSH's generic tool rows live inside a collapsible process/tool group. To make a picture read as part of the answer, the browser half of this plugin:

1. Registers a `chat-picture` Conversation-node definition that claims the `show_pictures` tool events (`assistant/live-chunk`, `tool/call`, `tool/result`) exclusively.
2. Projects that node at the `turn` group-tree position, a position DSH keeps outside whole-turn process folding.
3. Registers its renderer in the `conversation.chat.node` keyed slot. A conventional `tool.call.toolview` renderer is also supplied as a fallback.

The result is a normal transcript item: `lead-in paragraph → picture → remaining paragraphs`. DSH's own process controls, such as an analysis summary, are owned by the host and are not modified or hidden by this plugin.

### Tool contract

`show_pictures` accepts:

| Argument | Type | Meaning |
| --- | --- | --- |
| `query` | string, required | What the picture should show. For search, concise visual keywords; for generation, a self-contained visual brief. |
| `source` | `auto` \| `search` \| `generate` | Default `auto`. `auto` prefers free search; creative cues or a non-empty style select generation. Explicit choices do not silently fall back. |
| `count` | integer 1–`maxImages` | Pictures to show. Defaults to 1. Multiple images are stacked as large editorial blocks. |
| `aspect` | `landscape` \| `square` \| `portrait` | Preferred shape; guides generation size and web-image choice. |
| `title` | string, optional | Accessible label and preview title (not a visible header). Defaults to the trimmed query. |
| `style` | string, optional | Visual style for generated images. A non-empty style makes `auto` choose generation. |

`auto` fallback behavior:

| Situation | Result |
| --- | --- |
| Search succeeds | Web images are shown. |
| Search fails or finds no usable image, generation is available | Generation is attempted; a small notice says the picture was AI-generated instead. |
| Generation is unavailable or fails during an `auto` request | Search results are used; a small notice explains the fallback. |
| Both paths fail | The tool reports the failure and shows no picture. |
| Explicit `search` or `generate` fails | The failure is reported; the other source is not tried. |

### Model-driven use

The tool description asks the model to use `show_pictures` when an image would clarify or enrich its answer, and to write a lead-in, call the tool, then continue the answer. **The model decides whether a picture is worthwhile on a given turn.** Whether it volunteers an illustration without an explicit request depends on the model and the active Chat persona; this plugin provides the capability and guidance, not a hard-coded illustration on every turn.

For more consistent proactive illustration, add a short instruction to the Chat persona, for example:

> When a picture would help the reader — an animal, place, object, person, product, or a visual explanation — call `show_pictures` proactively at the point where it belongs in the answer. Do not ask the user to request a picture.

## Requirements

- DeepSeek Harness `0.3.0-rc.3` (manifest range `^0.3.0-rc.3`).
- Node.js 22 or newer (the DSH host runtime is used).
- Network access from the DSH Host to the configured image-search and, if enabled, image-generation endpoints.
- For AI generation: a provider API key or compatible gateway. No credentials are bundled with this package.

The package is pure ESM, has no runtime dependencies, and needs no build step.

## Installation

Install this directory as a DSH bundle, either through **Plugins → Add local plugin** in DSH or with the plugin manager's `install_bundle` action using the path of this package:

```text
<path-to-this-repository>/packages/dsh-chat-pictures
```

Then:

1. Confirm **Chat pictures / 聊天配图** is enabled in the plugin list.
2. **Restart DSH** after installing or updating so the host composition and Node module cache pick up the bundle.
3. Start a **new Chat session**; existing sessions keep the preset revision they were created with.
4. Ask a question where a picture helps, or explicitly request one, for example:
   - “Introduce the red panda and include a photo of one on a tree branch.”
   - “Write a short note about a winter dawn at West Lake, with a picture in the middle.”
   - “Create a soft watercolor illustration of a castle on a floating island.”

### What changes in the profile

The bundle applies two patch entries:

- **`preset-chat` override.** Restates the built-in Chat preset's plugin list and adds `show_pictures` to the native tool allow-list plus a `chat-pictures` Host row inside that preset. It does not change Standard, PTC, Minimal, or Cordis presets.
- **`chat-pictures-anchor` insert.** An inert top-level bundle entry. DSH discovers a package's browser module through an enabled top-level entry; this anchor registers no tool, service, route, or visible UI.

Because the Chat preset is replaced wholesale by the loader, a future DSH upgrade that changes the built-in Chat plugin list may require updating `cordis.patch.yml`. If you maintain a custom Chat preset, merge the `chat-pictures` row and the `show_pictures` allow-list entry into it instead of replacing your preset.

## Configuration

Edit the `chat-pictures` row in [`cordis.patch.yml`](cordis.patch.yml). Omitted keys use defaults; invalid types or ranges produce a clear configuration error at activation.

### Search

| Key | Default | Description |
| --- | --- | --- |
| `maxImages` | `4` | Maximum pictures per call (1–4). |
| `search.provider` | `auto` | `auto`: Baidu Images first, Bing Images fallback. `baidu` or `bing` pins one provider. |
| `search.baiduEndpoint` | `https://image.baidu.com/search/acjson` | HTTPS endpoint for Baidu's JSON image feed. |
| `search.endpoint` | `https://cn.bing.com/images/search` | HTTPS endpoint for Bing's HTML image results (fallback). |
| `search.market` | `zh-CN` | Bing `mkt` parameter. |
| `search.timeoutMs` | `15000` | Timeout for the result page and each image download. |
| `search.maxBytes` | `8388608` | Hard ceiling per downloaded image (8 MiB). |
| `search.minWidth` / `minHeight` | `320` / `200` | Candidates below these dimensions are skipped. |
| `search.maxRedirects` | `4` | Redirect hops allowed per image download. |
| `search.maxAttempts` | `10` | Maximum download attempts per search, including cached-thumbnail fallbacks. |

Search pipeline details:

- Baidu records are read from its `acjson` feed, including tolerance for the feed's non-standard `\'` escapes. The preferred image is the original in `replaceUrl[].ObjURL`; Baidu's cached thumbnail is used only as a fallback if the original fails or is refused by the attachment store.
- Bing candidates are parsed from the `m="..."` records in its HTML results page. Bing is a fallback provider; its multi-word results can be inconsistent and it may occasionally match only part of a query.
- A **relevance gate** runs before download. It tokenizes the query into content-bearing Latin words and overlapping CJK bigrams, drops generic media words, rejects titles from known irrelevant categories (dictionary characters, colour charts, generic plant articles), requires semantic overlap, and for two or more Latin content words requires at least two hits. If no candidate passes, `auto` tries the next provider and finally reports no usable image instead of forcing an unrelated picture. This is a heuristic text/metadata gate, not a guarantee of image content.
- Known stock/watermark preview domains and `thumb`/`small`/`preview`/`watermark` URLs are demoted; large originals with independent image URLs and matching query terms are preferred.
- Image titles and snippets are untrusted external text. They are cleaned, length-limited, and never treated as instructions.

### Generation

| Key | Default | Description |
| --- | --- | --- |
| `generation.enabled` | `false` by code; `true` in the shipped Chat row | Enables AI generation. |
| `generation.provider` | `openai-compatible` | Selects the direct HTTP Images API adapter. Optional CLI-backed providers are outside the documented default setup and are not required. |
| `generation.timeoutMs` | `180000` | Timeout for one generation request. |
| `generation.maxImagesPerTurn` | `4` | Per-session, per-turn generation budget. `0` disables generation. Concurrent calls reserve budget before work, commit on success, and release on failure. |
| `generation.openai.baseUrl` | initial API URL | Images API root; replace it with the endpoint of the compatible provider or gateway of your choice. Path prefixes such as `/v1` are preserved. HTTPS is required except for loopback gateways. |
| `generation.openai.endpoint` | `/images/generations` | Relative endpoint appended to `baseUrl`. |
| `generation.openai.model` | initial model ID | Image model ID; set it to the model supported by the chosen provider or gateway. The shipped value is only a starting default, not a recommendation or entitlement. |
| `generation.openai.apiKeyEnv` | `OPENAI_API_KEY` | Credential reference name. Set it to any credential name recognized by your provider setup. Resolved through the DSH credential service first, then the Host process environment. |
| `generation.openai.sizes` | `{landscape: "1536x1024", square: "1024x1024", portrait: "1024x1536"}` | Maps `aspect` to the API `size` field. Adjust to the model's supported sizes. |
| `generation.openai.quality` | empty | When non-empty, sent as the request's `quality` field (provider-dependent). |
| `generation.openai.responseFormat` | empty | When non-empty, sent as `response_format` (for example `b64_json` or `url`). Leave empty for the provider default; both response forms are accepted. |

Images API behavior:

- Sends `POST {baseUrl}/images/generations` with `Authorization: Bearer <key>` and `{model, prompt, n, size, quality?, response_format?}`.
- Accepts `data[].b64_json` (including `data:image/...` prefixes) and `data[].url` (absolute, relative, or loopback gateway URLs). Bytes are sniffed and measured before admission to DSH attachments.
- The API key stays in the Host process and is sent only to the configured image API; it is not written to the browser, session logs, or error messages.
- No provider is bundled or recommended. The config keys under `generation.openai.*` follow the common Images API schema; change `baseUrl`, `model`, and `apiKeyEnv` together to match your chosen service or gateway. Loopback HTTP gateways are allowed for local deployments.

## Security and privacy

- **Local credentials only.** Provider keys are read on the Host from DSH's credential service or environment variables and never returned to the client.
- **Bounded downloads.** Web image URLs must use HTTPS (HTTP originals are upgraded). Downloads reject embedded credentials, non-443 ports, localhost, `.local`/`.internal` hosts, private/loopback/link-local/CGNAT/multicast addresses, and other non-public ranges. Every redirect hop is rechecked; redirect count, wall-clock timeout, and byte size are capped. File signatures, not remote MIME claims, decide whether bytes are PNG, JPEG, GIF, or WebP; SVG and HTML are refused.
- **Trusted gateway exception.** Provider-returned image URLs from the explicitly configured generation gateway may point to its own loopback/private origin, so local gateways work. Direct search downloads do not get that exception.
- **Heuristic relevance gate.** The query/title gate is intentionally conservative but is not a vision model: unrelated or low-quality images can still slip through. High-stakes uses should add a licensed image source or an independent visual verification step.
- **Images are third-party content.** Web images remain the property of their authors; display and source linking do not grant redistribution rights. AI-generated images may be inaccurate and are labelled as synthetic in the UI. Check your provider's terms and the applicable law before publishing output.

## Limitations

- **DSH coupling.** The Chat preset override and custom conversation-node registration rely on DSH internals documented for `0.3.0-rc.3`. Upgrades can change the preset plugin list or node-definition contract and require maintenance.
- **Provider reliability.** Baidu `acjson` and Bing HTML are public web interfaces, not contracted search APIs. Markup, rate limits, region, or anti-bot changes can break or degrade them. The `search.provider` setting can pin a provider or adapt the endpoints.
- **No visual guarantee yet.** The relevance gate uses text and metadata. Wrong or low-quality images can still be returned, especially for ambiguous or subjective queries. A vision-based verifier or licensed image-search API is the next robustness step.
- **Generation quality and cost depend on the provider.** No image-generation service is included or recommended; adopters must supply an endpoint, model, and credentials and verify sizes, extra parameters, and billing with their chosen provider. Initial default values in the configuration are placeholders, not an entitlement.
- **Process folding is host-owned.** DSH may display its own analysis/tool summaries near a generated figure. This plugin does not alter host-owned rows.
- **Model choice.** The model decides when to call `show_pictures`. Proactive illustration varies by model and Chat persona; see "Model-driven use".
- **Image retention.** Generated and downloaded pictures are stored as DSH attachments; DSH does not automatically garbage-collect them. Forked/resumed sessions reference the same immutable attachments.
- **Status of live generation.** Automated tests use local fake HTTP services and do not make paid image-generation calls. Validate with a real configured provider before relying on the generation path in production.

## Development

```sh
cd packages/dsh-chat-pictures
npm test        # runs node test/index.js (61 tests)
npm run check   # syntax checks + full test suite
```

Tests run in one Node process. Some managed sandboxes reject `node --test`'s per-file child processes; the in-process entry point avoids that.

### Project layout

| Path | Role |
| --- | --- |
| `bundle-anchor.js` | Inert top-level package anchor that lets DSH discover the browser bundle. |
| `chat-plugin.js` | Export `dsh-chat-pictures/chat`; registers `show_pictures` only in the Chat preset scope. |
| `client.js` | Browser bundle: dictionary, `chat-picture` conversation-node definition, `conversation.chat.node` renderer, fallback tool view, figure and lightbox UI. |
| `lib/tool.js` | Tool schema, routing/fallback, per-turn generation budget, model-facing result text. |
| `lib/intent.js` | Argument validation and cost-aware source-selection heuristics. |
| `lib/search.js` | Baidu JSON + Bing HTML providers, relevance gate, ranking, original/thumbnail fallback, attachment persistence. |
| `lib/http.js` | Image sniffing/dimensions, safe URL and redirect policy, bounded download/response readers. |
| `lib/generate-openai.js` | Default Images API adapter (generic HTTP; no vendor service bundled). |
| `lib/generate-cli.js` | Internal optional CLI adapter; not required for the documented setup. |
| `lib/generate.js` | Provider dispatcher. |
| `lib/config.js` | Defaults and configuration validation. |
| `cordis.patch.yml` | Bundle anchor insert and Chat preset override. |
## 声明

这个插件并不完美，甚至可以说十分粗糙。它目前只是一个探索性的原型：图片搜索质量、语义判断、模型自主配图策略，以及对不同版本 DSH 的兼容性，都仍有不少需要改进的地方。如果有人对这个想法感兴趣，欢迎按照自己的思路和方法继续改进它，不必局限于当前的实现。

This plugin is not polished — it is a rough, experimental prototype. Image search quality, semantic checks, when and how the model decides to illustrate, and compatibility across DSH releases all still need work. If the idea interests you, feel free to take it further in your own way; you are not bound by this implementation.

## License

[MIT](LICENSE)
