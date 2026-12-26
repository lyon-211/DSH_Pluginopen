# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[semantic versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.1] - 2026-12-26

### Changed

- Documentation: clarified that the plugin is distributed through GitHub and npm
  only and is not listed in the plugin market; removed the plugin-market
  installation wording from the README and release notes.

## [0.2.0] - 2026-12-26

### Added

- Panel appearance row, opened from the **Aa Appearance** button in the panel
  footer: adjust the translation text size from 12 to 24 px in 1 px steps, and
  choose one of four theme-token backgrounds for the panel. Both preferences are
  remembered per browser and can be reset to defaults.

## [0.1.0] - 2026-11-27

### Added

- A badge that appears at the bottom-right corner of any text selection in the
  conversation column; hovering (or clicking) it translates the exact fragment.
- Five destination languages — 中文 / English / Deutsch / Français / Русский —
  switchable from the panel and remembered in the browser; switching re-runs the
  current translation.
- Translation runs on the model the Session is already using: the Session's
  latest request route, then the Agent's own options, then the deployment
  default. No fixed model id, no extra credential, no third-party translation
  vendor.
- A panel with loading, result and failure states, a copy action, `Esc` to
  dismiss, and pointer tolerance between the badge and the panel.
- The same operation is exposed to the agent as the `translate_text` tool, so
  the UI action and the agent call share one implementation.
- Selection is ignored inside inputs, text editors, and the badge's own panel,
  and is restricted to the main content column when the shell exposes that
  landmark.
