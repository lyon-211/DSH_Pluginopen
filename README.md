# DSH plugin workspace / DSH 插件合集

Experimental plugins for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)
(`dsh`). Each plugin lives in its own folder under [`packages/`](packages) and is
independently installable and publishable.

| Package | What it does |
| --- | --- |
| [`dsh-chat-pictures`](packages/dsh-chat-pictures) | Give the built-in Chat agent inline editorial pictures: Baidu (Bing fallback) image search first, optional bring-your-own-provider Images API generation, rendered as borderless figures between paragraphs. |
| [`dsh-hover-translate`](packages/dsh-hover-translate) | Select any text in a DSH conversation, hover the badge that appears at the bottom-right of the selection, and read a translation produced by the model the session is already using. |

## Layout

```
packages/<name>/          one self-contained DSH bundle per folder
  package.json            name, version, dsh.bundle.patch, dsh.client
  cordis.patch.yml        the Host row this bundle inserts
  index.js                Host half
  typert.host.js          hand-authored strict reflection for its Remote endpoint
  descriptor.js           the endpoint contract shared by both halves
  client.js               browser half (slots, badge, panel)
  locale/*.json           display metadata
  icon.svg                package icon
  scripts/check-contract.mjs   npm run check
```

## Development

Install a package folder through the DSH plugin manager's install-from-directory
action, then run its checks from inside that folder:

```sh
cd packages/dsh-hover-translate
npm run check        # syntax + contract invariants
npm pack --dry-run   # the published file list
```

Publishing happens per package: `npm publish` from inside the package folder.
The package's `repository.directory` points back at this repository, which is
what links the npm package to its source.

## License

MIT © 2026 Skizzen — see [LICENSE](LICENSE).
