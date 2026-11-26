# Frontend Architecture Document

**Feature-first, domain-oriented organization in an Nx monorepo**

## 1. Architecture manifesto

The system follows **Independent Full Applications + Shared Packages + Infrastructure Routing**.

Applications are grouped by business domain. Within each application, code is grouped by feature. Reusable code that is independent of a particular domain belongs in purpose-specific shared packages with explicit public APIs.

The structure is guided by these principles:

1. **Independent applications:** each domain application is independently deployable.
2. **Feature ownership:** keep the UI, model, hooks, API integration, and utilities for a user workflow together.
3. **App-local reuse:** entity models and behavior reused across features remain inside the owning application.
4. **Purpose-specific sharing:** share domain-agnostic capabilities through named packages.
5. **Thin routes:** route files render features and provide routing, layout, provider, loading, and error boundaries.
6. **Practical scaffolding:** create only the folders and packages needed by the working examples.
7. **Separate documentation responsibilities:** repository rules, reusable AI procedures, and detailed architecture documentation have their own locations.

Booking is the reference application with a small working booking flow. Finance is a minimal second application demonstrating routing and isolation.

## 2. High-level design



### 2.1 System organization


| Area                        | Responsibility                                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Applications                | Independently deployable domain applications with feature-first internal organization                            |
| Shared packages             | Domain-agnostic UI, layout, authentication, permissions, transport, navigation, observability, and configuration |
| Infrastructure routing      | Local proxy example and per-application deployment templates                                                     |
| Workspace tooling           | Nx tasks, caching, affected-project configuration, generators, and development scripts                           |
| Documentation and ownership | Architecture, coding standards, domain notes, ADRs, repository rules, and CODEOWNERS                             |




### 2.2 Reference applications


| Application | Role                                                                   |
| ----------- | ---------------------------------------------------------------------- |
| Booking     | Working reference flow: booking list, create form, and booking details |
| Finance     | Minimal second app demonstrating routing and application isolation     |




### 2.3 Shared package responsibilities


| Package         | Responsibility                                                    |
| --------------- | ----------------------------------------------------------------- |
| `design-system` | Tailwind tokens, shadcn primitives, and common UI states          |
| `app-layout`    | Header, sidebar, and page frame; applications supply navigation   |
| `platform-auth` | Session/bootstrap contract and authentication integration adapter |
| `permissions`   | Permission checks and UI guards                                   |
| `api-client`    | HTTP transport, normalized errors, and correlation IDs            |
| `navigation`    | Stable cross-app URL contracts and navigation helpers             |
| `observability` | Logging/error adapter with application and release metadata       |
| `shared-config` | Shared TypeScript, ESLint, and styling configuration              |




### 2.4 Scaffolding scope

This is a target structure. Scaffold only folders and packages needed by the reference applications. Start with shared UI packages, then add the platform adapters used by the sample flow.

## 3. Low-level design



### 3.1 Repository structure

```text
erp-frontend/
├── apps/                          # Independently deployable domain applications
│   ├── booking/                   # Reference app with a small working booking flow
│   │   ├── src/
│   │   │   ├── app/               # Thin routes, layouts, providers, and error/loading boundaries
│   │   │   │   └── bookings/      # List page; new/ form; [bookingId]/ details page
│   │   │   ├── features/          # User workflows; keep feature-specific code together
│   │   │   │   └── create-booking/
│   │   │   │       ├── ui/        # Form and presentation components
│   │   │   │       ├── model/     # Types, validation, constants, and workflow rules
│   │   │   │       ├── hooks/     # Feature-specific React state and orchestration
│   │   │   │       ├── api/       # Feature-specific requests and query/mutation hooks
│   │   │   │       └── utils/     # Small pure helpers used only by this feature
│   │   │   ├── entities/          # App-owned domain types and reusable domain behavior
│   │   │   │   └── booking/       # Booking model, mappings, and rules
│   │   │   ├── api/               # App-wide API setup and generated contracts, if available
│   │   │   ├── ui/                # includes shared components between features
│   │   │   ├── config/            # Typed, validated app environment configuration
│   │   │   ├── hooks/             # Domain-neutral hooks reused by features in this app
│   │   │   ├── utils/             # Domain-neutral pure helpers reused within this app
│   │   │   └── tests/             # Integration, contract, E2E, smoke tests, and mock fixtures
│   │   ├── docs/                 # App-specific knowledge and decisions
│   │   │   ├── overview.md       # Purpose, workflows, and terminology
│   │   │   ├── business-rules.md # Rules and constraints
│   │   │   ├── api-contracts.md  # Integrations and assumptions
│   │   │   └── adr/              # App-specific architecture decisions
│   │   ├── public/               # App-owned static assets
│   │   ├── .env.example          # Required public configuration; no secrets
│   │   ├── next.config.ts        # App route/asset configuration
│   │   └── project.json          # Nx targets and boundary tags
│   └── finance/                   # Minimal second app proving routing and isolation
│       └── docs/                  # Same app-documentation convention
├── packages/                      # Domain-agnostic code with explicit public APIs
│   ├── design-system/             # Tailwind tokens, shadcn primitives, common UI states
│   ├── app-layout/                # Header, sidebar, page frame; navigation supplied by apps
│   ├── platform-auth/             # Session/bootstrap contract and auth integration adapter
│   ├── permissions/               # Permission checks and UI guards
│   ├── api-client/                # HTTP transport, normalized errors, correlation IDs
│   ├── navigation/                # Stable cross-app URL contracts and navigation helpers
│   ├── observability/             # Logging/error adapter with app and release metadata
│   └── shared-config/             # Shared TypeScript, ESLint, and styling configuration
├── tools/                         # Reusable domain-app generator and development scripts
├── infra/                         # Local proxy example and per-app deployment templates
├── docs/                          # Workspace architecture, coding standards, and shared ADRs
├── .agents/skills/                # Repository AI workflows; Codex discovery location
├── AGENTS.md                      # Short architecture and coding rules for AI assistants
├── CODEOWNERS                     # App and shared-package ownership
├── nx.json                        # Workspace tasks, caching, and affected-project setup
└── README.md                      # Setup, commands, environment, and adding a domain app
```



### 3.2 Application folder responsibilities


| Location         | Responsibility                                                 |
| ---------------- | -------------------------------------------------------------- |
| `src/app/`       | Thin routes, layouts, providers, and loading/error boundaries  |
| `src/features/`  | User workflows, with feature-specific code kept together       |
| `src/entities/`  | App-owned entity types, mappings, and reusable behavior        |
| `src/api/`       | App-wide API setup and generated contracts, when available     |
| `src/config/`    | Typed and validated app environment configuration              |
| `src/hooks/`     | Domain-neutral hooks reused by features inside the app         |
| `src/utils/`     | Domain-neutral pure helpers reused inside the app              |
| `src/tests/`     | Integration, contract, E2E, smoke tests, and mock fixtures     |
| `docs/`          | App-specific overview, business rules, API contracts, and ADRs |
| `public/`        | App-owned static assets                                        |
| `.env.example`   | Required public configuration, without secrets                 |
| `next.config.ts` | Application route and asset configuration                      |
| `project.json`   | Nx targets and boundary tags                                   |




### 3.3 Feature example: files and responsibilities

The create-booking feature contains its form UI, React interaction, types and validation, requests/query integration, and local helpers. Booking entity code contains behavior and types reused across booking features.

```text
apps/booking/src/
├── app/bookings/new/
│   └── page.tsx                           # Thin route rendering CreateBookingForm
├── features/create-booking/
│   ├── index.ts                           # Public exports consumed outside this feature
│   ├── ui/
│   │   ├── create-booking-form.tsx         # Form rendering and UI event wiring
│   │   ├── create-booking-form.test.tsx    # Form behavior and accessibility tests
│   │   └── cargo-fields.tsx               # Feature-private group of form fields
│   ├── hooks/
│   │   ├── use-create-booking-form.ts     # Form state, submission orchestration, feedback
│   │   └── use-create-booking-form.test.ts # Hook behavior, when separate testing adds value
│   ├── model/
│   │   ├── create-booking.types.ts        # Form/workflow types; reuse entity/API types
│   │   ├── create-booking.schema.ts       # Input validation using the selected validator
│   │   └── create-booking.constants.ts    # Named defaults and workflow constants
│   ├── api/
│   │   ├── create-booking.ts              # Typed HTTP request using the shared API client
│   │   ├── use-create-booking-mutation.ts # TanStack mutation and cache invalidation
│   │   └── to-create-booking-request.ts   # Map form values into the API request contract
│   └── utils/
│       ├── normalize-booking-reference.ts # Pure input helper; no React or network calls
│       └── normalize-booking-reference.test.ts
└── entities/booking/
    ├── index.ts                           # Public app-local booking exports
    ├── model/
    │   ├── booking.types.ts               # Booking types reused across booking features
    │   └── can-cancel-booking.ts          # Domain rule; not a generic utility
    └── api/
        └── booking-query-keys.ts          # Query keys reused by list/details/mutations
```

Filenames illustrate the starter template. Include only files needed by the working example; the tree is not a checklist of empty files to create.

### 3.4 Feature folder responsibilities


| Folder     | Responsibility                                                                             |
| ---------- | ------------------------------------------------------------------------------------------ |
| `ui/`      | Form rendering, presentation components, and UI event wiring                               |
| `model/`   | Types, validation, constants, and workflow rules; reuse entity/API types where appropriate |
| `hooks/`   | Feature-specific React state, submission orchestration, and feedback                       |
| `api/`     | Typed requests, query/mutation hooks, request mapping, and cache invalidation              |
| `utils/`   | Small pure helpers used only by the feature                                                |
| `index.ts` | Public exports consumed outside the feature                                                |




### 3.5 Where hooks and utilities belong


| Code ownership                                   | Location                                         | Example                                     |
| ------------------------------------------------ | ------------------------------------------------ | ------------------------------------------- |
| React behavior used by one feature               | `features/<feature>/hooks/`                      | `use-create-booking-form.ts`                |
| TanStack Query integration for one feature       | `features/<feature>/api/`                        | `use-create-booking-mutation.ts`            |
| Pure helper used by one feature                  | `features/<feature>/utils/`                      | `normalize-booking-reference.ts`            |
| Rule/model shared by features of one entity      | `entities/<entity>/model/`                       | `can-cancel-booking.ts`                     |
| Domain-neutral behavior reused within one app    | `src/hooks/` or `src/utils/`                     | `use-page-title.ts`                         |
| Domain-agnostic behavior needed by multiple apps | Appropriate purpose-specific `packages/` package | A permission hook in `packages/permissions` |




### 3.6 Testing locations

Feature/component tests can live beside the files they test, as shown in the example. Add separate hook tests when they provide additional value. Application-level integration, contract, E2E, smoke tests, and mock fixtures belong in the app's `src/tests/` area.

## 4. AI workflows, documentation, and ownership



### 4.1 AI skills directory

Keep AI workflow instructions outside application source. The proposal places Codex workflows in the repository's `.agents/skills/` directory:

```text
.agents/skills/
├── add-domain-app/
│   └── SKILL.md                   # When/how to generate an app and validate its boundaries
├── add-feature/
│   ├── SKILL.md                   # Workflow for adding a feature from the starter template
│   └── references/
│       └── feature-example.md     # Optional detailed example loaded when needed
└── review-frontend/
    └── SKILL.md                   # Review workflow for ownership, types, tests, and UI
```

Each `SKILL.md` contains name and description metadata plus focused workflow steps. Optional `scripts/` and `assets/` folders hold executable helpers and templates. Prefer calling the existing generator in `tools/` instead of duplicating it in a skill.

### 4.2 Documentation responsibilities


| Location           | Responsibility                                                                     |
| ------------------ | ---------------------------------------------------------------------------------- |
| `AGENTS.md`        | Short repository architecture rules, coding rules, and commands                    |
| `.agents/skills/`  | Reusable task procedures                                                           |
| Root `docs/`       | Workspace architecture, coding standards, and decisions shared across apps         |
| `apps/<app>/docs/` | App purpose, terminology, workflows, business rules, API contracts, and local ADRs |
| `CODEOWNERS`       | Application and shared-package ownership                                           |
| `README.md`        | Setup, commands, environment, and adding a domain application                      |


Link to canonical documents instead of copying their full contents. Add skills when workflows are established. Other AI tools may require a different discovery path or configuration.

Every application follows the app-local `docs/` convention. Create documentation files as their content becomes useful, rather than adding empty placeholders. App documentation links to shared standards in root `docs/`. Keep `src/entities/` as the home for app-owned entity types and reusable behavior.

## 5. Architecture manifest

The following manifest summarizes the structure and responsibilities described above. It does not introduce additional architectural layers or implementation requirements.

```yaml
manifest_version: 1
architecture:
  organization: feature-first-domain-oriented
  system: independent-full-applications-plus-shared-packages-plus-infrastructure-routing
  workspace: nx-monorepo
applications:
  root: apps
  documentation:
    root: apps/<app>/docs
    files: [overview.md, business-rules.md, api-contracts.md]
    decisions: adr
  reference_apps:
    booking: small-working-booking-flow
    finance: minimal-routing-and-isolation-example
  internal_folders:
    app: routes-layouts-providers-and-boundaries
    features: user-workflows
    entities: app-owned-types-mappings-and-reusable-behavior
    api: app-wide-api-setup-and-generated-contracts
    config: typed-validated-environment-configuration
    hooks: app-local-domain-neutral-hooks
    utils: app-local-domain-neutral-pure-helpers
    tests: integration-contract-e2e-smoke-and-mock-fixtures
feature:
  public_entry: index.ts
  folders: [ui, model, hooks, api, utils]
shared_packages:
  root: packages
  ownership: domain-agnostic
  public_apis: explicit
  names:
    - design-system
    - app-layout
    - platform-auth
    - permissions
    - api-client
    - navigation
    - observability
    - shared-config
support:
  generators_and_scripts: tools
  proxy_and_deployment_templates: infra
  architecture_and_domain_docs: docs
  ai_workflows: .agents/skills
  repository_rules: AGENTS.md
  ownership: CODEOWNERS
  workspace_tasks_and_caching: nx.json
  setup_and_commands: README.md
scaffolding:
  create_only_what_reference_apps_need: true
  start_with: shared-ui-packages
  add_platform_adapters: as-needed-by-sample-flow
```

