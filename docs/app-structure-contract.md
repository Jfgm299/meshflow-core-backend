# MeshFlow App Structure Contract

## Purpose

MeshFlow Core uses one app model for everything that can appear as an app in the product. The implementation source can differ:

- **System/core apps** are implemented inside Core for now.
- **Remote-service apps** are delivered by external app packages and manifests.

Both must still be represented by explicit descriptors/manifests so Core can reason about catalog entries, installation state, versions, compatibility, and future settings discovery without hardcoding domain apps.

## Shared app concepts

| Concept | Contract |
|--------|----------|
| App id | Stable machine identifier, unique in Core (`settings`, `app-store`, `expenses`, etc.). It is used for registry lookup, installation records, routing, and settings ownership. |
| Name | Human-readable display name. |
| Version | Semver version for the app descriptor/manifest. Any Core/app model change must bump Core package version and affected app versions. |
| Publisher | Owner or issuer of the app (`meshflow` for Core-owned apps). |
| Type | System/core apps use `system-core`. Remote-service apps use `remote-service`. Older system app records may have been represented as `remote-service` before this contract split the types. |
| Settings schema | App-owned schema reference describing configurable settings. Settings UI must discover this from descriptors/manifests instead of hardcoding app-specific settings. |
| Compatibility | Semver range declaring which Core versions can run the app. Remote apps validate this during manifest loading. System apps declare the same concept in their descriptors. |
| Lifecycle / installation | Core tracks app definitions, app versions, app installations, and app settings. Core apps are auto-installed for users; remote apps are installed from catalog versions. |
| Registry / catalog representation | Registry/catalog entries are projections of app definitions and versions. Remote apps come from registry documents; system apps are seeded from formal descriptors. |

## System/core apps

System apps are MeshFlow-owned product apps implemented by Core modules. The current system apps are:

- `settings` — user/system settings surface.
- `app-store` — app catalog and install/update surface.

Current architectural decision:

- They remain internal Core modules in this batch.
- They are no longer anonymous inline seed objects.
- They are represented by formal descriptors under `src/modules/core-apps/`.
- Their descriptor and manifest type is `system-core`; older persisted records may have used `remote-service` before this contract.
- Their database representation preserves existing behavior otherwise: `isCore = true`, internal URLs, and automatic installation/settings rows.
- Descriptor manifests include remote-manifest-like fields where useful: `schemaVersion`, `id`, `name`, `version`, `publisher`, `compatibility`, `service`, `permissions`, `settings`, `collections`, and `automations`.

This gives Core one app vocabulary without pretending that system apps are deployable remote packages yet.

## Remote-service apps

Remote apps are package/manifest-based apps synchronized from registries.

Remote apps use the `remote-service` app type. Remote app manifest validation still requires `type: "remote-service"`; `system-core` is reserved for Core-owned system app descriptors and manifests.

A valid remote-service app must provide:

1. A registry entry with app id, latest version, manifest URL, package URL, and checksum.
2. A manifest whose `id` and `version` match the registry entry.
3. Valid semver `version` and valid `compatibility.core` range.
4. A service declaration (`baseUrl`, `healthPath`, `openapiPath`).
5. Generic permissions, settings schema reference, collection schema references, automation manifest reference, and optional job declarations.

Core remains domain-agnostic: manifests must not encode Finance/Fitness/etc. behavior into Core. Domain semantics belong inside the app package/service and app-owned schemas.

## Settings app direction

The future Settings app should behave like phone Settings:

- Show general system/user settings owned by Core.
- Discover per-installed-app settings from each app descriptor/manifest.
- Render or route app-specific settings from exported settings schemas.
- Avoid hardcoding Finance, Fitness, or any other domain app inside Core Settings.

For this batch, no dynamic Settings UI or new settings endpoints are introduced. The descriptor contract is the preparation layer.

## Credentials and integration secrets

`app_settings.settingsJson` is generic user/app configuration storage. It must not store integration credentials, OAuth tokens, refresh tokens, API keys, or other secrets directly.

Future integrations must use dedicated tables/modules with appropriate hashing/encryption, rotation, revocation, audit, and access-control semantics. `settingsJson` may store non-secret preferences and references, not raw credentials.

## Version discipline

When Core/app model code changes:

1. Bump the Core package version.
2. Bump any affected system app descriptor versions.
3. Remote apps bump their own manifest/package versions when their app contract changes.
4. Keep compatibility ranges explicit so Core can reject incompatible remote apps.

This batch bumps the Core package version and the shared system app descriptor version because the app structure contract and system app manifests changed.
