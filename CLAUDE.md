# the-citadel — Claude Context

## Project Overview

A fullstack playtesting management tool for **A Game of Thrones: The Card Game (LCG)**. Manages draft/playtest cards, reviews, suggestions, and Discord/GitHub integration.

Stack: React + TipTap (frontend), Node/Express + Redis (backend), shared `common/` models.

---

## Loading States

**Every page, and every data-fetching component inside one, gets a skeleton — no exceptions.** A component whose content depends on a query must render a skeleton shaped like its own final layout while that query is loading, not `null`/`undefined` and not an unconditional render that only fills in numbers once data arrives. A page built the second way collapses to whatever height its data-independent chrome happens to leave, which reads as the page being broken rather than loading. `client/src/pages/suggestions/index.tsx` (dashboard stats, the Recent Suggestions rail, Suggestion Spread, the approval panel) and `client/src/pages/project/projectDetail.tsx`/`client/src/pages/card/cardDetail.tsx` (gated on one record) are the two shapes this takes — a gate on the page's one dominant query, which shows the page loader described below, or matched per-section skeletons when several independent queries drive different parts of the same page — pick whichever fits, but never neither.

**Always consider a fade-in on the swap from skeleton to real content** (see `client/src/components/reveal.tsx`) — it's what makes the transition read as content arriving rather than the page flickering. Not every case needs it (a value popping into an already-stable layout is often fine on its own), but it should be a deliberate call, not an omission.

**Build a long page in pieces, not in one commit.** The project page used to mount all four tabs and every faction carousel at once - one synchronous commit which held the whole page, its toolbar included, unresponsive for seconds while looking ready. Tabs on the project and card pages are now built when first opened (an `openedTabs` set, kept after, so a revisited tab keeps its state), and the carousels go through `hooks/useProgressiveMount.ts`: one at a time from the top, each a `startTransition` scheduled after a painted frame and an idle callback, so input always goes first and what is seen first arrives first. A section not yet built renders its own skeleton. Every page but Home is also a `React.lazy` chunk (`pages/index.tsx`). Inside a carousel, each card is only built once it nears the visible part of its row (`NearbyMount`, an IntersectionObserver rooted on the row with a row's width of margin), holding its own skeleton until then.

**Every page loads the same way: nothing, then a spinner if it's slow, then its sections fade in once.** Before a page can draw - the sign-in check (`AuthGuard`, inside a shell of the real navbar), its code arriving (`Page`'s `Suspense`), the user and project it checks against (`Page`), or the record it is gated on (`ProjectDetail`, `CardDetail`, the playtesting update and review pages) - all that shows is `components/pageLoader.tsx`: nothing for 300ms, then a spinner over "Loading...". Most loads never reach it, so nothing flashes. A load passes through several loaders in turn, each a new instance, so one taking over from another (still mounted, or gone within 100ms) carries on the same wait's clock and doesn't fade in again - restarting per instance blanked the spinner out between stages. **There are no whole-page skeletons, nor a generic one.** A full skeleton of the project page was tried and dropped (its pieces were taken away for the real page, whose sections then faded in from nothing - shapes already on screen disappearing and fading back), and so was a generic title skeleton, which never looked like any page's own title. **A first load always ends.** Each page route has its own `errorElement` (`RouteError`, inside the app's shell with the navbar kept, always offering Reload, and saying the Citadel may have just been updated when the page's code failed to download); a gating record which fails shows the page's own error; and every query times out after 20s (`withQueryTimeout` in `api/index.ts` - mutations are exempt, as renders, syncs and publishes can rightly run longer), so a server which stops answering ends on an error rather than a spinner forever. When a page draws, its top-level sections fade in once each, staggered from the top (`<Reveal index={sectionIndex++}>`, or `components/revealSections.tsx` for a page whose sections are the children of one wrapper). A section still waiting on its own data arrives as its own skeleton inside that fade, and its content then takes the skeleton's place - the suggestions page's pattern, and the project's Development sections (`projectSectionSkeletons.tsx`). A tab opened after the page drew fades in on its own; the tab the page opened on arrives with the page, so it never fades twice. The content area holds at least a screen's height beneath the navbar, so the footer doesn't ride up while a page is loading. A `PageItem` may name a `preload`, run by the route's `loader` the moment the route matches: the project and card routes start their chunk, their own record and (for a project) its cards there, so those overlap the sign-in check instead of queuing behind it. Prefetches use exactly the arguments the page asks with, so the two share one request. **Route elements are keyed by their path** (`router.tsx`): React Router renders them unkeyed and every route has the same `ProjectScope > Page` shape, so React kept one `Page` - and the `Suspense` inside it - from route to route, and since a navigation is always a transition, a page suspending on its code held the page being left on screen until it arrived (2-5s in dev) instead of showing the loader. Once the first page has drawn, `preloadPages` (`pages/preloadPages.ts`) fetches the likely next pages' code one idle moment at a time, and `server.warmup` in `vite.config.ts` has the dev server compile them as it starts. A slot waiting to load is `components/slots/slotSkeleton.tsx` on both the drafting board and the project's carousels.

**Don't mount work that isn't visible yet.** A component behind a toggle, tab, or "show more" that hasn't been opened shouldn't be constructed at all — mounting it early (even off-screen) still pays for its queries, memoized derivations, and any nested layout-measuring components (eg. `SlidingPages`) on every visit to the page, which is exactly the kind of avoidable cost that makes a page feel slow to first paint. Gate its mount on having been opened at least once, not just on visibility.

---

## Modals

**Every modal is `client/src/components/modal.tsx`, never HeroUI's `Modal` directly** (`ModalContent`/`ModalHeader`/`ModalBody`/`ModalFooter` still come from HeroUI). It is HeroUI's with two defaults changed — `placement="center"` and `scrollBehavior="inside"` — so neither is written at a call site. Scrolling inside the body is what keeps the header and the top-right close button on screen however long the content runs; below `sm` the base may grow to the full screen height less its own margin, where HeroUI holds back 8rem at every width. No modal carries a height cap of its own any more; one that ever needs to should prefix it `sm:` for the same reason. Two modals opt out of `inside` on purpose, and so let their close button scroll away with a tall modal on a phone: `publishReleaseModal` (`outside`) and `arrangeModal` (`normal`, with a scrolling wrapper of its own for the card flights).

---

## Artwork System

### Model (`common/models/artwork.ts`)

Owns the artwork lane end to end — the status/type constants live here, and `common/models/slots.ts` re-exports them so a slot's three lanes stay importable together. The dependency runs one way: `slots.ts` imports from `artwork.ts`, never the reverse.

`IArtworkProgress` holds `status`, `type`, and **three side-by-side detail blocks** (`sourced`, `commissioned`, `ai`). They are deliberately not a union — switching type must not discard what was already gathered under the old one.

**`ArtworkContactState`** — `none → contacted → responded → granted`, with `denied` off to the side. One progression, not separate flags, so impossible combinations can't be represented. `ContactPicker` draws the run as chevrons and **denied as a separate button** — it isn't a step, it's the run being called off, so while it holds the chevrons grey out and go inert. Un-denying lands on `responded`.

**`ISourcedOption.ffg`** — existing FFG-owned art. **Purely informational** — never satisfies the permission gate; the manager decides.

**`IArtist.blanketPermission`** — stands in for a granted reply, since it was granted once for everything.

**`IArtworkProgress.assignee`** — Discord id of **one** person — deliberately not a list. Multiple owners was considered and dropped: it is rare for more than one person to actually be doing the work, and a field built to hold several would spend its display budget (a stacked avatar group, a `+N`) on a case that almost never happens instead of reading cleanly for the case that always does. Shared work still needs somebody it belongs to.

- **Outside the draft entirely** — `pages/card/artwork/assigneeField.tsx` reads and writes it directly against the server, not through the form's `set()`/dirty-tracked Save. Who has the piece has nothing to do with its type, status or any requirement, so tying it to the same Save would make picking somebody wait on an unrelated decision, or force through changes the person editing wasn't ready to commit. It reads `committed?.assignee`, not `draft.assignee`.
- **Read, not picked, most of the time**: `Assigned to {avatar} {name}` as a line of text with a pencil, not a search field sitting there unused. The pencil swaps the line for `components/data/userAutocomplete.tsx` (the picker `AiPanel`'s "Generated by" already had — paged/searched users, whoever is picked fetched by id alongside the page since a saved choice may sit outside it — pulled out so the two share one implementation), a **danger-coloured trash button**, and a check in the pencil's place; either saves immediately and swaps back to the line. With nobody assigned the line is replaced by an **"Assign to..." button** doing the same thing from empty — `variant="flat"` with a `faUserPlus` icon, matching how `sourcedPanel.tsx`'s own "Add option" reads as a button rather than as loose text. Sits on the title's own row, inline and right-anchored from `sm` up; stacked on a phone it drops under the name, left-aligned, at a smaller text size (`text-xs sm:text-sm`, matching the avatar's `!size-5 sm:!size-6`).
- **The trash button, not the picker's own clear, is how an assignment is removed.** `UserAutocomplete` carries no clearing affordance of its own — picking nobody isn't a state the picker itself needs to express, since `AssigneeField`'s trash button already covers it directly (`save(undefined)`, bypassing whatever is mid-pick in `pending` entirely) without requiring a selection to be landed on empty first. An `isClearable`/`onClear` pass-through was tried here first and pulled back out once the dedicated button replaced it, rather than being left in place unused.
- **Clearing it is real work, not an omission.** `Joi.string().allow("")` (not left merely optional) and the field always PATCHes as `pending ?? ""`, never as a key left off the request. `PATCH /slots/:slot` merges the incoming `statuses.artwork` over the stored one **one level deep, then `replaceOne`s the whole document** — a key genuinely absent from the request is a key the merge cannot touch, and `JSON.stringify` drops any key whose value is `undefined` before the request ever leaves the browser. Sending `undefined` to mean "clear this" therefore does nothing: the request arrives without the key at all, and the stale value underneath survives untouched. `""` is a real value that survives the trip and the merge, so it lands and is genuinely cleared. Every reader already treats `""` as "nobody" for free, since `!assignee` is JS's own falsy check.
- **Optimistic display**: a successful save sets a local override shown immediately, rather than waiting for the invalidated `getSlot` refetch to bring the same value back around — dropped again once the refetched `assignee` prop actually matches it, so a change made elsewhere afterwards is never masked by this tab's own stale override.

> **`type` clears the same way.** Deselecting the type tile leaves `draft.type` undefined, which would vanish from the request just as an `undefined` assignee does, so the artwork tab sends `type: draft.type ?? ""`. Unlike `assignee`, `PATCH /:slot/artwork` then drops an empty `type` from the merged record rather than storing `""` - `IArtworkProgress.type` is an `ArtworkType`, and a stored `""` would contradict it. Any other top-level key of `IArtworkProgress` which ever needs clearing has the same problem and wants the same treatment.

**`IArtworkPrep`** — `{ flag, done }`. Advisory only — outstanding prep never blocks a status, and rides in the checklist as **a single row** listing every flag with the handled ones struck through, rather than a row each: six chores reading as loudly as the work which actually gates the artwork is how the two get confused. Edited as **one tri-state control** cycling not-needed → needed → done, since two checkboxes can express "done but not needed" and this can't. Until a type is chosen there is no piece to prepare, so `visiblePrep()` reports none and the Preparation section, its checklist row and its share of the count all stand down — whatever was flagged against an earlier attempt stays on the record without speaking.

### Status — derived, not driven

**The status is a consequence of the details, never a gate on them.** This is the single most important rule; violating it deadlocks the UI (a card can't be repaired if the repair is what's being blocked).

| Status     | How it's set                                   |
| ---------- | ---------------------------------------------- |
| Pending    | Derived — no type chosen                       |
| Acquiring  | Derived — type chosen, artwork not yet in hand |
| Confirming | Derived — artwork in hand and permitted        |
| Complete   | **Manual only** — never awarded automatically  |

- `inferredStatus()` re-derives on every detail change, **including backwards** — clearing a final artwork drops Confirming to Acquiring. The re-derivation only touches the **draft**: the `StatusStepper` above the editor renders the _committed_ status, so the track is a record of where the card stands rather than something which slides forward the moment a link is pasted. It moves when the save lands.
- Complete is never _awarded_ by automation, but it **is given up** when the data no longer supports Confirming-level requirements. A card can't stay finished once its artwork is gone.
- `inferredStatus` delegates the advance decision to `artworkBlocker` rather than re-checking the rules, so automation can never pick a status the API would refuse.
- Saving details that move the status opens `confirmStatusChangeModal.tsx` first — from → to with the lane icons, and `statusReason()` for why. Automation deciding the track is the design; deciding it _silently_ isn't.
- Free manual override lives **only** in `artworkStatusModal.tsx` — any status, including corrections backwards. Unsupported statuses render disabled with their reason via `StatusStepper`'s per-step `isDisabled`/`disabledReason` — offered-and-explained, never picked-then-refused. The artwork tab's **Mark complete** is not a second override: it offers exactly one move, the one automation is forbidden to make, and only while the draft already sits at confirming.

### Gating — `artworkBlocker(artwork, target, artists)`

Shared by the API and the UI so the refusal and the on-screen reason are the same sentence. Returns `undefined` when the status is reachable — the first unmet entry of `artworkRequirements()`, which is the one statement of the rules. The checklist at the top of the tab renders that same list with its `done` flags, so what a person is told is left and what the API insists on cannot drift apart. `ArtworkChecklistItems` is that list without the notice around it, and the project's Artworks list reuses it inside a tooltip (titled "Artwork Checklist") behind **one dot per task** — a filled circle for done, an empty one for not. Prep is a single dot, matching the single row the checklist draws it as, and `remainingTasks()` counts the same way, so nothing on the row can disagree with the list behind it. A blocker is deliberately not named there: which task is next only matters once you are working on the card, and by then the tooltip has all of them. It deliberately says nothing about the status: where the track lands is settled at the point of saving, by `confirmStatusChangeModal`.

| Transition            | Sourced                          | Commissioned         | AI          |
| --------------------- | -------------------------------- | -------------------- | ----------- |
| → acquiring           | type chosen                      | type chosen          | type chosen |
| → confirming/complete | selected option, permission held | artist + artwork url | artwork url |

Enforced in `PATCH /projects/:number/slots/:slot` **only when the artwork status is actually changing**. A record already sitting at a status it no longer satisfies must stay editable, or repairing the details it's missing would be impossible.

Field validation is separate from the gate and runs the site's usual way: `useFormValidation(Slot.ArtworkProgress)` + a HeroUI `Form` carrying `validationErrors`, exactly as `releaseChecksModal.tsx` does it. `Slot.ArtworkProgress` is the same Joi object PATCH validates, so nothing is mirrored in client code — each input's `name` is its schema path (`ai.url`, `sourced.options.0.url`), and anything left over lands in `FormValidationSummary`, since only the current type's panel is mounted. `EditArtistModal` follows the same pattern against `Artist.Draft`.

A **sourced option requires both a link and an artist, but only while sourced is the type in use** — `sourcedOption(isInUse)` in `schemas.ts`, selected by `sourced: Joi.when("type", { is: "sourced", … })`. In use, an option is a piece being put forward, so a row saying neither which piece nor whose is an empty row rather than a candidate; held rather than used, it is a record of an approach nobody took and answers for nothing, which is what stops options gathered under one type blocking a save of another. `type` is read as a **sibling**, not a root ref, so the condition reads the same whether the tab validates this object alone or PATCH validates it nested under `statuses.artwork` — and it survives the `.fork("status", …)` that `Slot.Full` applies. Changing type, or adding/removing an option, calls `clearErrors()`: errors are addressed by index, so an insertion renames every one after it, and nothing left over can be trusted to still describe the row it sits on. Both errors land on their own field — `ArtistSelect` takes a `name`, and `SourcedOptionCard` is handed the option's schema `path` (`sourced.options.0`) and derives `.url`/`.artist` from it, so one prop covers both. Both fields also carry **`isRequired`**, as `EditArtistModal`'s name field does. That is what makes them behave like the rest of the site rather than only like a Joi check: `HeroUIProvider` sets no `validationBehavior`, so every field falls through to react-aria's **`"native"`** default — nothing shows until a submit is attempted, and from then on the field answers for itself on blur and change. No form here validates on blur before that first attempt; if that is ever wanted it belongs on the provider, in one place, not on this form alone.

Links go through the shared `Link` rule in `schemas.ts` — whole `http(s)` addresses, blank always fine. `artworkUrlIssue()` still mirrors it, but only to decide whether a link is worth pointing an `<img>` at.

> Clients without `READ_ARTISTS` skip the client-side gate entirely (`artworkTab.tsx`, `artworkSummary.ts`). Blanket permission can't be judged without the artist list, and guessing would refuse a save the server would have taken.

### Storage

**Artwork is a URL. Nothing is stored server-side.** `ArtworkImage` renders straight from the host with skeleton/loaded/failed states — a dead link gets its own "image unavailable" state rather than a broken icon, since it's a real outcome. The frame is a fixed shape but the piece is `object-contain`, never cropped to fill it: artwork arrives in every ratio, and a crop hides the part being judged.

`driveFileId()` **parses the address rather than pattern-matching it** — `new URL`, host against a known list, then `searchParams.get("id")` before falling back to a `/file/d/{id}` (or lh3's bare `/d/{id}`) path. Drive hands the id out both ways and orders the query however it likes (`open?id=…&usp=drive_fs`, `download?id=…&export=view`), so reading `id` as a parameter is what makes its position among the others, and whatever follows it, stop mattering.

`displayableUrls()` returns **every host worth trying**, best first, because a Drive link points at a viewer page and an `<img>` aimed at one receives HTML. Drive serves the same file from two hosts that fail independently — `drive.google.com/thumbnail?id={id}&sz=w1600` (fast, reliable, size-capped) then `lh3.googleusercontent.com/d/{id}` (original, rate-limits). `ArtworkImage` walks the list on error and only reports failure once all are spent; that inconsistency is what made a piece which loaded yesterday read as missing today. Either host only works while the file is shared with anyone holding the link, so a Drive image that won't load from both is nearly always a sharing setting — the failure state says so.

GridFS upload was considered and deferred; Drive archiving remains pencilled in for a later update.

### UI

- `client/src/pages/card/artwork/` — the card's **Artwork** tab (`cardDetail.tsx` now has Development/Artwork tabs). One dirty-tracked save writes the whole artwork block.
- `client/src/pages/project/artworks/` — the project's **Artworks** tab, between Development and Releases. Composes cached slots/cards/artists queries; no dedicated endpoint.
- `client/src/components/artwork/` — shared: `ArtworkImage`, `ArtworkReveal`, `ArtistSelect`, `CostInput`, `EditArtistModal`.
    - `ArtistSelect` shows **one** square button sized to the field (not to the button scale — a labelled HeroUI field is taller): add when nothing is picked, edit when something is.
    - `artworkFocus.tsx` is the piece filling a darkened screen, with its alt and an "open original" link beneath it. It is driven **entirely by the trigger's measured `DOMRect`** — `origin` is both where the flight starts and whether it is open at all — and animates `top/left/width/height` on a single portalled `fixed` image. Framer's shared layout (`layoutId` on both thumbnail and copy) was tried first and is wrong here: on the way back framer animates the _thumbnail_, which lives in a rounded `overflow-hidden` frame, so the returning piece is cut to that frame for the whole journey. One element, no clipping ancestor, nothing to crop. Portalled to `document.body` for the usual reason — `SlidingPages` carries a transform, and a transformed ancestor makes a `fixed` child position against that ancestor rather than the viewport. It takes the trigger's already-loaded host as `src` and puts it at the head of `displayableUrls`, so the focused copy draws instantly instead of re-walking the candidates.
    - `ArtworkImage` **opens it from the frame itself**: shrinking under hover/press (`whileHover` 0.97, `whileTap` 0.94) is the invitation, and the origin is the `<img>`'s own rect, so the first frame of the flight is pixel-for-pixel what was already on screen. Only a `loaded` frame offers it — there is nothing to look at closely in a placeholder.
    - The Artworks row's preview icon opens it too, but from **a plain `Tooltip`, not `TouchTooltip`**: `TouchTooltip` calls `preventDefault`/`stopPropagation` on a tap to open itself, so the tap never reaches a click handler. Plain `Tooltip` leaves hover to show a small preview on desktop and the tap free on a phone, which is the right split — a phone has one gesture, and it should go straight to the piece.
    - `ArtworkReveal` is the canvas for artwork which may not exist yet — nothing is reserved until there is a whole link worth drawing, and the frame opens into the space the fields give up. `layout` is on only for the length of that reveal, or every unrelated reflow above it slides the whole row too.
    - `CostInput` is one money field: the amount formats itself in the chosen currency, whose code is picked from a compact `Select` in `endContent`. Amount and currency are entered and cleared **together** — emptying the amount drops the pair, which is the only way to record "no cost". Symbols come from `Intl.NumberFormat` with **`currencyDisplay: "narrowSymbol"`** — the default gives "US$", not "$". `formatCurrency` in `client/src/utils.tsx` defaults to the same, so a cost reads identically in the editor and in the project list.
    - `EditArtistModal`'s danger zone deletes. Whether anything still credits the artist is only knowable server-side (`slots.byArtist`), so the button is always live and the server's refusal is surfaced verbatim rather than guessed at client-side. `DELETE /artists/:id` takes optional `project`/`number` naming **the card the modal was opened from**, whose own credit doesn't count against the removal — that one reference is the caller's to clear, and `onDeleted` drops it from the draft as the modal closes. Every other card's is not, so the refusal stands. The message stays generic ("still credited on one or more artworks") rather than listing codes. `ISlotRef` is threaded `ArtworkTab → Sourced/CommissionedPanel → ArtistSelect → EditArtistModal`. Note the draft is only _cleared_, not saved — the stored slot keeps the dangling id until someone saves the artwork, which every reader already tolerates (`artists.find` → `undefined`).
    - **Forms carry ids, and a form only answers its own submit.** A `Form` in a modal opened from another `Form` reaches that outer form two ways: HeroUI's `Form` calls `useContextProps(props, ref, FormContext)`, which `mergeProps`-es any enclosing form's props over its own and **chains** anything matching `on[A-Z]` (so the outer `onSubmit` is _called directly_, first); and React bubbles the submit event through the portal to it. Adding an artist saved the whole artwork, status-change confirmation and all. `editArtistModal` owns `edit-artist-form` with its Add button bound `form={ARTIST_FORM_ID}`, and `artworkTab` owns `artwork-form` and returns early unless `e.target` is that form. The `e.target` check is what closes both routes at once — the event always reports the form it actually fired on, whichever way the handler was reached.
    - **Where the modal lives in the DOM is irrelevant** — HeroUI already portals to `document.body` (react-aria `Overlay`), and a portal deliberately keeps the React tree it came from, which is what both routes travel along. `portalContainer` cannot help.
- The Artwork lane capsule in `cardProgress.tsx` opens `artworkStatusModal.tsx` (manual status only), which links through to the full tab via `useHistoryState("tab")`.
- `components/statusNotice.tsx` — the slim "where this stands" line used above the artwork detail. Deliberately **not** a HeroUI `Alert`: an alert announces a problem and takes the room to match, where these are a record's steady state and sit there permanently.
- `components/actions/processActions.tsx` — the actions that move a record on (Save, Discard, Add option). Icon + text at the foot on desktop; on a phone they lift into the floating column left of the page's own FAB (`bottom-6 right-20`, filling leftwards), so they stay reachable however far down the form you are. One component, not two sets of markup — that drift is how a save button ends up existing on only one breakpoint. The mobile column is **portalled to `document.body`**: a transformed ancestor (`SlidingPages`, carrying the artwork editor) makes a `fixed` child position against that ancestor instead of the viewport, and the buttons disappear. Portalling then costs the buttons the containment everything else on a slid-away page gets for free, so the column is gated on `useIsPageActive()` — otherwise leaving the editor leaves its Save floating over the list behind it. The foot buttons are deliberately **not** gated: they travel with their own page, and pulling them mid-slide reflows it on the way out. Because there is one floating column per page, the owning page holds the whole action list: `artworkTab.tsx` supplies **Add option** as well, and `SourcedPanel` renders its own copy desktop-only.
- Sourced options drag with a **`DragOverlay` + `dropAnimation`**, the same pattern as the release board (it reuses `releaseDnd.ts`'s exported `dropAnimation`). Dragged in place, the carried card has no flight of its own — the others slide aside and it appears in the gap. Framer's `layout` on the row wrapper is switched off for the length of the drop, or it animates the same move a second time from pre-drag measurements and pulls the list out from under the overlay.
    - The overlay is **portalled to `document.body`**, as dnd-kit advises wherever the list has a transformed or clipping ancestor — this one has both. The overlay is `position: fixed` against the viewport, so a transform above it (`SlidingPages`' travel, Framer's own layout work) moves its origin and the card leaps away from the cursor at pickup; the editor's clipping then cuts it off at the page edge. Same trap as the `ProcessActions` mobile column.
    - The **final choice is out of the sort entirely** — `useSortable({ disabled: { draggable: true, droppable: true } })`. Draggable alone isn't enough: left droppable, another option could still be dropped above it and displace the piece that leads the list. Its grip folds away (width + opacity) rather than vanishing, since a handle offering a drag that goes nowhere is worse than no handle.
- The sourced option's header **wraps rather than squashes**: the title takes the slack and truncates first, the two icon buttons are `shrink-0`, and the chips carry `basis-full order-last` below `sm` so they drop to their own line instead of shouldering the buttons off the card. The chips are gathered into an array first so the row is only rendered when there is something to put in it.
- An artwork row's rules are **standalone `Divider` elements at a fixed `h-6`**, not borders on their neighbours. A border takes the height of whatever it is attached to, so a row carrying an avatar was ruled taller than a row without one, and the list read as ragged for a reason nothing on screen explained. The checklist owns the rule to its left rather than the row drawing it, so both go together when there is no artist list to tick anything off against — a rule with nothing after it is a mistake. A rule must also never sit **on** the `ScrollShadow`: the shadow is a `mask-image` on that element, and a mask takes the element's own border with it, so the rule would fade out exactly when you scroll. **A row is three fixed things and one that scrolls**, in that order: the card (accent, progress ring, name, release), then _who has it and how it is being obtained_ — the assignee and the type icon sit together with nothing between them, right-anchored so both sit flush against the rule that follows — then a rule, then the run that scrolls, then the checklist. Only the middle run has no fixed shape, so it is the only part that scrolls, inside a `ScrollShadow` whose faded edges are what say there is more. `artworkDetails()` builds it as **one dot-separated run in a fixed order with the maker always first** (artist for sourced and commissioned, the tool for AI) — a run whose important part moves around is a run nobody can skim down a column of. The assignee is a **fixed-size slot even when nobody is assigned** — a dashed ring standing in for an avatar — because it sits beside the type icon in a pair that has to hold its width whichever way it comes out; a slot that collapsed to nothing when empty would make the type icon jump to fill it, and the rule after the pair would land somewhere different row to row. That pair right-anchors only from `sm` up, where it is a cell in a table row; stacked on a phone it is a line of its own and left-aligns like everything above and below it, and the type — an icon alone in the desktop cell, a tooltip's hover away — writes its name out instead, since nothing on a touch screen is hovered. `AssigneeAvatar` repeats the same `useGetUserQuery({ discordId })` lookup `UserAvatar` already makes internally, purely for its `TouchTooltip` (`Assigned to` in dim caps over name/username, matching how `data/userSelect.tsx` draws a picked person) — the two share a cache key, so this costs a second subscription, not a second request. The preview slot to the right of the row is **held empty from `sm` up** even when there is no preview, since everything left of it lines up against that column's edge; stacked on a phone there is nothing to line up with, so the slot goes and the pencil centres.
- The Artworks filter chips scroll sideways on a phone rather than wrapping (a filter row growing taller pushes the list it filters off the screen), inside a HeroUI **`ScrollShadow`** — a chip cut off at a hard edge reads as the end of the row, so the overflow fades. The shadow reports itself away once the chips wrap at `sm`, since there is then no overflow for it to point at.
- The project's Artworks list is built as **one flat run of `ListEntry` values** — release headers and card rows as siblings — not rows nested inside an element per group. A grouped wrapper has to be keyed by its release, so turning grouping on or off changes that key and React unmounts every row inside it; they remount rather than move, and a layout animation has nothing to animate. Measured on the real page, a row jumped 6210px in two frames before this and travelled it across 21 after. Rows reorder with `layout` inside `<AnimatePresence mode="popLayout">` (the default holds a leaving row's space until its fade ends, so survivors can't start moving), and carry `w-full` because popLayout lifts exiting entries out of flow.
- `components/slidingPages.tsx` — the Wizard's slide-and-measure behaviour extracted for reuse. `WizardPages` is now a thin wrapper over it, and the project's Artworks tab uses it to travel to the artwork editor rather than opening a dialog. Each page is wrapped in a **`PageActiveContext`** (`hooks/useIsPageActive`) saying whether it is the one on show. `inert` and clipping only reach what a page draws inside its own subtree, so anything it portals elsewhere has to be told to stand down — see `ProcessActions`. It defaults to `true`, so nothing outside a `SlidingPages` is affected. Clipping is **`overflow-clip`, not `overflow-hidden`**: hidden is still a scroll container, so focusing a field on the page which has slid in lets the browser scroll the box and drag the page beside it back into view — on a phone that surfaced the Artworks filters along the screen edge. Inactive pages are clipped to their own width as well, so a chip row's negative margin can't overhang past the active page; the active page stays unclipped so its tooltips and popovers still escape. The measured height eases via Tailwind's **`transition-height`**, but **only while travelling between pages** — an `isTravelling` flag raised when `currentPage` changes and dropped when a page wrapper's own `transform` transition ends (the slide always runs, where the height may not change at all between two pages of the same size). On mount, and whenever the page on show resizes by itself, the container simply takes the right height. The transition used to be a standing state withheld for the first measurement, first by an effect and then by waiting two painted frames, and both were guesses at when mounting had finished: inside something still mounting, such as a modal, the class and the first height arrived together and a wizard modal opened as an empty box for half a second. Tying it to the page change needs no guess, since nothing can ease before somebody has travelled. Dropping the transition outright was tried too, but it also killed the animation between two already-measured pages (eg. Wizard Back/Next), which is a real value easing to another real value and animates cleanly.
    - **`history` (a key) + `onPageChange` make each page change a browser history entry**, so back/forward travel between pages rather than leaving the route (`hooks/useSlidingPagesHistory.ts`). Entries are pushed onto `window.history` directly, not through the router. `ScopedSearchParamsProvider` **writes only when the scopes change, never on a location change alone** (the router's setter and state are read through a ref): on back/forward the router catches up before the page's own state does, so a write then put the stale scopes — the page just left — back into the address bar for a frame. It also skips a write that would leave the url unchanged. Which page an entry showed is recorded against the router's `idx` in session storage (with the pathname, so a position later reused by another route is ignored) — `idx` is the one part of an entry's state a replace never rewrites. Returning to the page directly behind steps back instead of pushing, so in-page back buttons don't pile up entries — but **only onto an entry recorded while this page has been mounted**: storage survives across routes, and a stale record once stepped "back" onto an unrelated suggestion's page. Pages whose second page is named by the url (`?editing=` on Artworks/Refinements) re-read it in `onPageChange`, since the entry's url may name a different card than the one last opened.
- `ArtworkTypePicker` folds on a phone. Three stacked tiles between the checklist and the fields is most of a screen spent on a question already answered, so once a type is picked the others fold away. **The way back to them is a corner control on the chosen tile, in the same spot the lock takes** (`faRepeat`, becoming `faXmark` while open) — a chevron beside the section title is a control sitting away from the thing it acts on, and the two states are mutually exclusive anyway: a settled type cannot be changed, so nothing ever has to choose between them. Both are laid **over** the tile rather than inside it, because the tile is a `<button>` and a button cannot hold another one, and the tile takes a `pr-9` to leave room. The fold itself is **pure CSS, no hooks** — the fold is a `grid-rows-[0fr]` → `grid-rows-[1fr]` transition over an `overflow-hidden` child, `sm:grid-rows-[1fr]` reopens every tile on desktop, and `sm:hidden` retires the change control there. No measuring, no media-query hook, and nothing that needs to know the viewport in JS. The gap between tiles is `pb-2` **inside** each tile against a `-mb-2` container, so a tile folding away takes its own spacing with it rather than leaving a grid gap to snap shut at the end.
    - Once the saved status reaches **confirming or complete the type is settled** (`isLocked`) — the artwork is in hand, so how it was obtained is a matter of record. Only the chosen tile stays lit; the rest go inert and dim, and the chosen one carries a **lock icon in its top-right corner**. A line of prose under the section title said the same thing at ten times the width, so it went. That escape hatch is real, not a phrase: `artworkStatusModal` can always drop the status to acquiring or pending, which unlocks the picker again.
- The type's detail panel is keyed by type inside an `AnimatePresence mode="wait"`, so it is **lowered into place and lifted away** (`y: -16` ↔ `0` with opacity) rather than appearing. `mode="wait"` is what makes a type swap read as a swap: the old block leaves before the new one arrives, in the place it left.
- **Dirty means "says something different", not "is a different object"** — `comparableArtwork` prunes blank strings, `false`, empty arrays and objects, and levels `Date` against the ISO string the API returns, then `artworkTab` compares the two prunings. Editing rarely leaves a field absent; it leaves it unset, unticked or emptied, so `{ ffg: false }`, an emptied option list, and a type chosen then chosen again to clear it all used to offer a save with nothing in it. Only emptiness is dropped — a number is always a statement, so a zero cost survives.
- Saving carries the status **as an argument** (`save(status)`) rather than through the draft, so a confirmation turned down leaves the draft exactly as it was. That is what lets **Mark complete** — the `StatusNotice` which animates in under the checklist while the saved status is confirming — ask for the one status automation never awards without first writing it into the draft, and it goes straight through: the button _is_ the confirmation, so `confirmStatusChangeModal` would only ask the question twice. It appears on `isChecklistDone` — **every** row ticked, prep included. Prep never gates a _status_, since a piece can be permitted and in hand with tidying still to do, but it does gate signing off, which is the claim that nothing is left at all.
- Progress % is **status-driven, unchanged** — `cardLaneBreakdown` was deliberately not touched, so one definition of progress holds everywhere.
- `components/sortSelect.tsx` is the one sort control, shared by the project's Development and Artworks lists. A `label` reading "Sort by..." spends a whole field on what the icon already says, so the chosen order is what the field shows.

---

## Suggestions

- **Editing keeps reactions; only a stat change removes approval.** Reactions are opinions their givers can revisit; an approval vouches for how the card plays, so `clearApprovalOnStatChange` (PUT `/suggestions/:id`) drops `approvedBy`/`approvedAt` when `isSameCardStats` (`common/utils.ts` - `isSameCard` less `flavor`, `designer`, `illustrator`) says the card plays differently, logs `suggestion.unapproved` and posts the usual "Approval Removed" notice. The editor's warning (`hasApprovalToClear`) reads the same rule.
- **Deleting leaves the way somebody came** - `hooks/useLeaveRoute.ts` steps back past every entry pushed since the route was arrived at (per pathname, since a route moving between records keeps its component), and only falls back to a path when the router's `idx` says nothing in the Citadel lies behind. Its `isLeavingRef` stops the page's own not-found redirect racing it.
- **"All Suggestions" returns to the list as it was left** - the suggestions page writes its scoped params to session storage on every change (`lastSuggestionsSearch.ts`), and the detail page links to that.
- **Search narrows the advanced filters** rather than being switched off by them. Merging a search branch into a filter branch is a real AND (`mergeBranch` in `suggestionServerFilter.ts`): two regexes on one field become one pattern of lookaheads, an exact value must already be allowed, and a branch nothing could satisfy is dropped. The bar stays from `sm` up and folds on a phone only while filtering with nothing typed.
- **Linking a legacy suggestion is one modal** (`linkSuggestionModal.tsx`) behind both "Link to X" and "(and N others)", owned by the detail page. With other suggestions matching the card (`ISuggestionCardMatch.others`, now the suggestions themselves) it opens on a choice: the first pick is linked, later picks are deleted (only where `canDeleteSuggestion` allows), the rest left alone; then a confirmation. With nothing else to choose from it opens straight on the confirmation. POST `/:id/developed-as` takes `discard` and checks every id before writing anything.
- **Bulk actions** - the browse grid's Select button, or holding a card on a touch screen (`useLongPress`, as the Spread wheel does), picks suggestions; `SuggestionBulkBar` floats at the foot of the screen at every size. `suggestionBulkBlockReason` (`common/utils.ts`) is the one rule for whether an action applies to a suggestion: the bar counts with it, and POST `/suggestions/bulk` gates each id with it before running the same function its own route uses (`setApprovalAndLog`, `deleteSuggestionAndLog`, the repository's `react`/`unreact`). What doesn't apply is skipped with its reason, never failed.

---

## Refinement (`common/models/refinement.ts`)

- **Decided is not resolved.** An open inquiry can carry one decision: `addressedIn` (a card update claims to fix it, set by ticking it in the card editor) or `noChange` (`{ by, at, note }`, the card stays as it is). Never both — the latest wins, so a claim clears `noChange` and marking no change clears the claim. Either way it still awaits somebody **resolving** it, the decision makes the resolution note optional, and it stops the inquiry going stale. `inquiryDecision()` is the one reading of which applies; `isInquiryUnhandled()` (open, nothing decided) drives the Refinements list's **Unhandled** filter. The legacy `rejected` _status_ is a different thing (a close) and is no longer produced — see `schemas.ts`.
- **Refinement checks never go stale.** The version is stamped for the record only; an update asks for a second look through its undecided inquiries going stale instead. `isCheckStale` still governs **release** checks.
- **The row icon carries its state** (`components/refinement/inquiryChip.tsx`): a decision badge in the bottom corner (green check addressed, grey dash no change) and a primary dot in the top corner while a thread is open (`isInquiryDiscussing`), in em of the icon so they scale with it.
- **The card editor shows the open inquiries beside the card** (`InquiryReference`, behind the header's "Inquiries (n)" toggle, mounted only while shown). It sits under the preview in a column the preview measures to fit a plot, so it is `md:w-0 md:min-w-full` — it must take the column's width without adding to it.
- **The forum's buttons are links, never handlers.** The opening post's top-level action row (outside its container) holds View Inquiry / Resolve / No Change, each `inquiryLinkPath(..., action)` — `?tab=refinement&inquiry=n&action=resolve|noChange`. `cardDetail` consumes `inquiry`/`action` through `useConsumableParams`, and `RefinementTab` answers the action once, when the record and user have loaded: the modal opens, or a toast says why it can't (resolved, already decided, no permission). There is deliberately no Discord modal routing — the page already knows who is asking and has the note field. `refreshOpening` re-draws only that last row on every state change by sending the earlier components back as JSON; a post whose last component is not an action row predates it and is left alone.
- **Card images in the forum**: the opening post shows the card, and a newly claimed inquiry's thread gets an "Addressed in X" notice with the draft's note and image (a withdrawn claim gets "Fix withdrawn"). A hosted image is used where there is one; a draft has none and is rendered and attached. Rendering failing never fails the post.

---

## Card Editor System

### `CardEditor` (`client/src/components/cardEditor/index.tsx`)

The main orchestrator component. Manages `DeepPartial<ICard>` state and controls field visibility/availability via two mechanisms:

- **`inputOptions`** prop: per-field `"disabled"` or `"hidden"` override
- **`visibility` state**: computed from `card.type` and `card.faction` — determines which fields are structurally applicable

Key behavior: `applyDefaults()` adds/removes fields based on type (e.g. `icons` only on `character`, `unique` on `char/attach/location`, `loyal` only for non-neutral factions, never on `agenda`).

---

### AbilityTextEditor (`client/src/components/cardEditor/components/abilityEditor.tsx`)

TipTap rich-text editor for card ability text.

#### Text Format (storage ↔ editor)

| Storage (`card.text`)   | Editor HTML                                     |
| ----------------------- | ----------------------------------------------- |
| `\n`                    | `<br>`                                          |
| `[military]` (icon)     | `<span data-thrones-icon="military">` atom node |
| Plain text              | Plain text                                      |
| `<b><em>trait</em></b>` | `<i>` (the Trait mark)                          |
| `<b>` (`Action:` etc.)  | `<b>` (the TriggeredAbility mark)               |

- **Incoming** (`convertIncomingText`): `<b><em>…</em></b>` → `<i>`, `\n` → `<br>`, tokens → icon spans
- **Outgoing** (`convertOutgoingHtml`): `<br>` → `\n`, icon spans → `[name]`, `<i>` → `<b><em>…</em></b>`

**This editor holds a second vocabulary, and the translation is what contains it.** Everywhere else `<b>` and `<i>`/`<em>` are styling that combines freely; here they are two mutually exclusive _meanings_ — an ability keyword and a trait — which is why the Trait mark is a single `<i>` inside the document. Storage doesn't get to keep that: bold-italic is `<b><em>` in every field, so the pack export needs exactly one conversion (`toThronetekiText`) rather than one per source. Records written before the format arrived already hold `<i>`, so they read in unchanged.

#### External sync (`useEffect` in `AbilityEditor`)

Syncs external `value` into the editor when NOT focused, comparing `convertOutgoingHtml(editor.getHTML())` against `text` — same representation on both sides, so a synced value doesn't get reset out from under an untouched editor.

**An editor reports a change, never its own contents.** Mounting dispatches transactions of its own — twice over under `StrictMode` — and `onUpdate` fires for them, so an emit which isn't compared against what was last sent upward hands the field an empty document in place of the value it is still waiting to receive. That wiped `card.note` before the note ever reached the editor. Both editors compare first, and `RichTextArea` additionally ties that record to the editor instance it describes, since a change of `features` tier rebuilds the editor and the replacement takes its content from the render which created it.

---

### TipTap Extensions (`client/src/components/cardEditor/components/abilityEditorExtensions.tsx`)

#### `TriggeredAbility` (Mark → `<b>`)

- Auto-applied by `AutoTextConversions` when line starts with ability keyword prefix (see `ABILITY_TEXT_REGEX`)
- Mutually exclusive with `Trait` mark
- **Backspace handler**: instead of deleting a character, removes the mark from the whole paragraph and sets `markRemovedKey` meta to prevent immediate re-application

#### `Trait` (Mark → `<i style="font-weight:700">`)

- Auto-applied when `***text***` is typed (strips asterisks, wraps inner text)
- Mutually exclusive with `TriggeredAbility` mark
- Same Backspace handler pattern as `TriggeredAbility`
- Note: `addOptions` sets `class: "italics"` (wrong CSS name; actual styling comes from `<i>` tag + inline style)

#### `AutoTextConversions` (Extension — ProseMirror `appendTransaction` plugin)

Watches for non-history doc changes and applies three auto-conversions in a single transaction:

1. `***text***` → Trait mark (strips `***` wrapper)
2. `ABILITY_TEXT_REGEX` match → TriggeredAbility mark
3. `:iconname:` or `[iconname]` → AbilityIcon node (if name is a valid `abilityIcons` key)

Key details:

- Skips if the transaction was its own (via `autoConvertKey` meta)
- Skips history-only transactions (`addToHistory === false`)
- Respects `markRemovedKey` to avoid re-applying a mark the user just backspace-removed
- Processes all `pending` replacements sorted **descending by position** to avoid position drift

#### `AbilityIcon` (Node — inline atom)

- Stored in HTML as `<span data-thrones-icon="name">[name]</span>`
- NodeView renders as `<span class="font-thronesdb">` with Unicode char from `abilityIcons` map
- Insert command: `editor.chain().focus().insertThronesIcon(iconName).run()`

#### `NewLine` (HardBreak extension)

Overrides `Enter` to always insert a `<br>` (hard break) instead of a new block.

---

### Key Regexes

```
ABILITY_TEXT_REGEX  /^((?:(?:Forced )?(?:Reaction|Interrupt)|(?:When Revealed)|(?:(?:Plot |Draw |Marshaling |Challenges |Dominance |Standing |Taxation )?Action)):)/
TRAIT_HIGHLIGHT_REGEX  /\*\*\*(.+?)\*\*\*/
ICON_REGEX  /(?::([a-zA-Z0-9_]+):|\[([a-zA-Z0-9_]+)\])/
```

---

### `abilityIcons` (`common/utils.ts`)

Maps icon name → ThronesDB font Unicode character. Valid icon names (used in both the toolbar and ICON_REGEX matching):
`military, intrigue, power, baratheon, greyjoy, lannister, martell, thenightswatch, stark, targaryen, tyrell`

---

### Other Editor Components (`client/src/components/cardEditor/components/editorComponents.tsx`)

| Component              | Field       | Notes                                                |
| ---------------------- | ----------- | ---------------------------------------------------- |
| `FactionSelect`        | `faction`   | Dropdown with thrones icons                          |
| `TypeSelect`           | `type`      | Dropdown with type icons                             |
| `UniqueButton`         | `unique`    | Toggle, only shown for char/attach/location          |
| `LoyalButton`          | `loyal`     | Toggle, only shown for non-neutral non-agendas       |
| `CostInput`            | `cost`      | Parses number, `"X"`, or `"-"`                       |
| `StrengthInput`        | `strength`  | Parses number or `"X"`                               |
| `ChallengeIconButtons` | `icons`     | Three-button toggle group, character only            |
| `TraitsInput`          | `traits`    | ComboBox, adds on Enter or `.`, strips trailing dots |
| `PlotStatInputs`       | `plotStats` | 2×2 grid: income, initiative, claim, reserve         |

---

### Data Models (`common/models/cards.ts`)

- `ICard`: base card (faction, type, name, text, traits, cost, strength, icons, plotStats, etc.)
- `IPlaytestCard extends ICard`: adds project, number, version, draft, note, github, discord
- `Cost`: `number | "X" | "-"`
- `Strength`: `number | "X"`
- `PlotValue`: `number | "X"`

---

## Rich Text (`common/richText/`)

**One stored format, converted per destination.** Prose is html — `<b>`, `<em>`, `<s>`, `<u>`, `<code>`, `<cite>` for marks; `<p>`, `<h1>`–`<h3>`, `<ul>`/`<ol>`/`<li>`, `<blockquote>`, `<pre>` for blocks; `<br>`; and `[military]` for icons, the spelling the pack data already uses. **Bold-italic is `<b><em>`, never `<i>`.** `<i>` is accepted on the way in (legacy records, and the pack dialect) but never written.

`format.ts` is the one statement of that vocabulary, and `walk()` the one parser: a single pass handing **generated markup and user text to separate handlers**. That split is the whole point — only the text handler escapes, so a marker a converter emits can never be escaped by mistake, and a `*` somebody typed can never become emphasis. An AST was considered and rejected as far more machinery than string→string converters need.

| Target    | Converter                       | Icons                             |
| --------- | ------------------------------- | --------------------------------- |
| Discord   | `toDiscord(html, { emojis })`   | guild emoji, else `House Martell` |
| Github    | `toGithub(html)`                | `House Martell`                   |
| Pack json | `toThronetekiText(html)`        | `[martell]` (untouched)           |
| React     | `components/richText.tsx`       | `<ThronesIcon>`                   |
| Plain     | `toPlain(html)` / `plainLength` | readable name                     |

- **Discord emoji are fetched, never hardcoded** — `discordService.syncEmojis(guild)` writes them to Redis **keyed by guild id** (the same emoji may exist in two guilds with different ids) on every sync, initial or cron, and on `GuildEmojiCreate/Update/Delete`. One log line per guild says how many were loaded. `getEmojiMap()` reads that back through a 60s cache. There are deliberately **no aliases**: a name that doesn't match is a naming inconsistency to fix in Discord, not to paper over in code.
- **`toThronetekiText` is deliberately not built on `walk`**, which expands `<i>` into `<b><em>` — the exact opposite of what the pack format wants. It runs the conversion the other way as a short sequence of replaces.
- **Two boundaries speak the pack dialect**: `toJSONExportCard` (the data PR) and `renderPlaytestingCard`/`renderCardSuggestion` (the card image, whose renderer reads `<i>` as bold-italic). Converting inside `getBaseCardValues` would be wrong — the card editor takes its form values from there, and they must stay in the stored format or opening a card would rewrite its text on the way in.
- **`sanitiseHtml` runs at the boundary, not on read** — a Joi `.custom()` on the shared `richText()` rule in `schemas.ts`, which celebrate then writes back over `req.body`. Nothing outside the format is ever persisted, so a reader which forgets to sanitise has nothing to be caught out by. It rebuilds from a whitelist rather than stripping, so a tag outside the format loses the tag and keeps its text — which is also how the stored `<a>` elements were removed, needing no step of their own.
- **`truncateHtml`/`chunkHtml` take a `measure`**, defaulting to readable length. A target which adds markers of its own charges for those too, so the Discord sinks pass `(html) => toDiscord(html, { emojis }).length` and the limit means what Discord actually counts. Cuts land on block boundaries and reopened marks are closed, so a fragment can never leave a marker half-written.
- **`fromLegacy` upgrades what came before**, telling the two old shapes apart by whether they carry a tag: card text was already html (just `<i>`-spelled), prose was plain text using the old renderer's conventions (`***bold-italic***`, `**bold**`, `- ` bullets, bare newlines). Migration `010_richText` applies it across `cards.text`, `cards.note.text`, `suggestions.card.text`, `projects.description`, `playtestingUpdates.description` and `reviews.additional`.
    - It **verifies every card before writing anything**: `toThronetekiText(fromLegacy(text)) === text`, aborting with the offending codes if not. `syncDataPullRequests` byte-compares generated pack json against the development branch to decide whether to commit, so text which doesn't convert back exactly would rewrite every pack file on the next sync.
    - The migration package is CommonJS on ts-node while `common/` is ESM, so it reaches the real converters through a **`ts-node.moduleTypes`** override in `migration/tsconfig.json` rather than copying them. Duplicating the converter the verification pass exists to check would defeat the check. Two more entries there are load-bearing for the same reason and nothing else: `rootDir: ".."`, since a compiler cannot emit a file above its own root (which is also why `start` points into `dist/migration/src`), and a `common/*` path mapping, since `common`'s files import each other through that alias. What is deliberately **not** there is `common/**/*` in `include` — tsc follows the imports on its own, and listing the directory only forces files nothing reaches to compile too.
    - It assumes **data which has never been converted**. The repair pass which unwound an earlier, buggy run of this same migration (double-encoded entities, an escaped `<nl/>`) has been taken back out now that no stored document carries the signature — a migration reading its own past output is a workaround, not a shape the code should keep carrying. `<nl/>` itself is still handled, since that one is genuine legacy content rather than damage.
- **`RichTextArea` names its features individually** — `headings`, `lists`, `quote`, `code`, over and above the marks and icons every field has. Not a tier, because what suits a field is not a point on a scale: a release note wants lists without wanting headings, and a project description is a sentence where either would be a mistake. A feature works by leaving extensions out rather than hiding buttons, so a field offering no way to make a heading registers no keymap for one and cannot be pasted one either. Nothing currently asks for `headings`; it is there for a field which one day will. The list is compared **by contents, not identity** — a caller writing it inline hands over a new array on every render, and rebuilding the editor for that would drop the document.
- **`RichTextArea` finds its own errors.** It calls `useFormValidationState` from `@react-stately/form` with its `name`, which is the same `FormValidationContext` HeroUI's `Form` fills from `validationErrors` — so a field is wired up by being named, exactly as a `Textarea` is, and nothing is threaded through props. `isInvalid`/`errorMessage` remain as overrides, with react-aria's own precedence (a controlled verdict beats the form's). The error clears on the next real edit, mirroring the `change` event `@react-aria/form` listens for on a native input. `@react-stately/form` is declared as a direct dependency rather than borrowed from HeroUI's tree: the context is a module-level instance, so a second copy would silently read nothing.
- **Links are deliberately not part of the format.** They were built and then taken back out: the anchor never survived contact with the places prose is actually read — a card note's tooltip closes before the click lands, and a link in a review was not clickable at all — so the mark, its modal, its `Ctrl+K` chord and its `<a>` handling in every converter are gone. Stored ones unwrap to their text on the way through the sanitiser, and their address is lost with them.
- **Discord italics are `_`, not `*`.** Marks combine, and `*__~~x~~__*` leaves the italics unrendered where `___~~x~~___` is read as the underline-italic Discord already understands. The cost is that `_` only opens on a word boundary, so italics starting mid-word do not render — rarer than the combination above, and the marker Github uses anyway.
- **An empty editor emits `undefined`, not `""`** — a cleared field is stored as absent rather than as a value which happens to be empty.

---

## Shared Sync & Data Practices

**Syncs run as a batch, and only what is created is put in order.** `server/src/concurrency.ts` is the one standard for every sync (Discord, GitHub, anything else). `inOrder` starts every item at once and `orderedStep` wraps just the call which creates something whose place matters — a thread, an announcement, an issue — taken in the items' order: by project / number / version for cards, reviews and issues, by slot number for slot threads, by project and version or release number for announcements, by when it was made for anything without a number. Everything else (rendering, reads, edits, DMs) overlaps freely, and a new sync should not process its items one by one. `syncInOrder` adds one lock per item, taken in that same order up front so overlapping runs can neither double-create nor deadlock; `keyedMutex` is the per-key lock. A run-level lock stays only where a run persists what it posted (the announcement and release-check syncs), and the data pull request commits one project at a time because the projects share a branch. Forum order follows creation only if the forum is sorted by creation time.

**A thread's name follows its record.** Wherever a sync already holds a thread it calls `syncThreadName` (`discord/utils.ts`), which renames only when the name differs, and every name goes through `fitThreadName`. Discord allows a channel two renames in ten minutes, so a refused rename comes back as a `SyncProblem` rather than an error, which `finishSync` reports as the sync's status with when to try again (`syncErrorDescription` on the client): suggestion, card and review syncs then leave `lastSynced` unstamped so the next sync tries again, and planning and inquiry threads need nothing stamped since they compare names on every sync. Inquiry names (`syncInquiryThreadNames`) are checked on every slot sync and on any sync of a slot's latest card; editing an inquiry redraws its opening post (`editInquiryDiscussion`), but the rename is left to that sync so the two never spend both renames on one change.

**Paged reads have a stable order.** `doRead` (`data/repositories/shared.ts`) falls back to the record's own keys whenever a page is asked for, so a default or tied sort can't repeat or drop records between pages.

**Records are compared and re-created by their content, not their auditing.** `AUDIT_FIELDS` and `hasSameContent(a, b, ignoring)` (`common/models/shared.ts`, beside `IAuditable`) compare two records ignoring `_metadata`, who made them and when; the repositories use the same function to decide whether an update changed anything. `create(..., keepCreation)` lets a record re-created under a new key (a card moved to another slot) keep when and by whom it was made.

**Write only the field you own after slow external calls.** Whatever was read before a Discord or GitHub call may have changed by the time it returns, and writing the whole record back silently undoes that. A record's metadata is therefore set with a targeted update (`slots.setMetadata`) rather than by re-saving the record.

**Screen size is named by Tailwind's sizes, never by device.** `useBreakpoint(size)` (`hooks/useBreakpoint.ts`) says whether the screen is at least `sm`, `md`, `lg`... wide - the same line as the `sm:` and `md:` classes - so code that can't be markup alone reads `!useBreakpoint("sm")`, not "is a phone". **A page's guide is a `GuideBubble`** (`components/guideBubble.tsx`) below `sm`: a primary bubble at the bottom right, portalled and held to the page and tab on show, opening the same guide modal as the labelled button from `sm` up. It takes the left-most place the page's other floating buttons leave: each of those renders a `FloatingSlot` with its place (0 by the edge, one more for each further left), and `useNextFloatingSlot` gives the guide the next.

**Every card badge is sized from the card it sits on**, never from the screen. `CardBadgeLayer` (`components/cardCornerBadges.tsx`) is an `inset-0` size container over the card, and everything inside it is in em of a `7cqmin` font size, so a badge is the same share of a card at any size and either orientation. `CardCornerBadges` brings its own layer; a badge placed anywhere else on a card (the bottom-right sort badges) goes in one too. Pure CSS - no observer per card, no reference width carried to a flying copy, which takes the same share of itself.

**Work with a progress hook uses `showLiveToast`** (`client/src/components/liveToast/`): one toast that spins while `useProgress` reports `working`, then turns into a check or an error and goes green or red in place. The colour follows a marker in the title through a `:has()` rule, since HeroUI fixes a toast's colour when it opens.

---

## Drafting (draft projects)

A draft project is built slot by slot before it is initialised into real cards. Everything below is gated on `project.draft`; owners (`IProject.owners`) hold every project-scoped permission, but only global `EDIT_PROJECTS` may change who the owners are.

### Slots

- **A slot is a place for one card**, with conditions (`SlotCondition[]`, one per stat), the slot options `important`/`notes`, and a preference order where #1 is the **Favoured** card. `fitsSlot` is evaluated server-side for the suggestion filter, since X and "-" pass any range and the generic filter cannot say that.
- **The editor's Slots page works in groups** (`slotGroups.ts`, `projectSlots.tsx`): factions sharing one scheme share a group. **The order of the groups is the numbering** — a group's slots take the numbers after the groups above it, faction by faction. Groups are draggable by a handle (`@dnd-kit/sortable`, a `DragOverlay` copy of the whole row, dashed outlines beneath every row, rows closing instantly on pickup so dnd-kit measures their final heights); hovering shows the numbers each group would take. Save sends `slotCounts` and `slotOrder` with the project.
- **Slots are removed, never closed.** Lowering a count deletes a faction's last slots with their cards (a suggestion among them is free to be drafted elsewhere) and closes their Discord threads with a notice. There is no closed state on a slot.
- **A slot is shown the same way once initialised.** `components/slots/slotFrame.tsx` frames every card in the project's gallery (carousels and search) as it frames a pile while drafting, its menu offering only **Edit options** to `EDIT_SLOTS`. A card which strays tints its frame and says why in the strip (`issues`), rather than adding a badge to the card. The card page shows each slot option as its own chip beside the release chip (`pages/card/slotChips.tsx`) - **Conditions**, **Important** and **Notes**, drawn alike - worded for playtesters, who know cards rather than slots ("Card Conditions"); each condition is marked met or not against the visible card, and a released card is told what was asked but not judged. Editing them is the header's **Edit Slot Options** action, a button from `sm` up and a dropdown entry below it like every other. The editor holds the card to its slot wherever it is opened - `DraftActions` takes the slot from its caller (the card page's own query, or the project's slot list in the Detail view, never one request per row) - and warns on renaming the card of an important slot.
- **Renumbering** (`renumberSlots` in `draftSlotService.ts`) runs after every slot save and moves slots and their cards (codes included) through `renumberDocuments`: every number is lifted by an offset first, then set down, so old and new numbers never collide. There is no transaction — an interrupted run leaves numbers lifted, and the next save repairs it. Planning threads are refreshed afterwards; **card-forum previews are deliberately not touched**, so the cards are only marked updated.
- Templates live in `common/models/projects.ts` per project type. A cycle has `Custom` and `Standard` (120 slots); an expansion has `Custom` alone for now, and both are expected to move into configurable settings. A project whose slots stray from its template becomes Custom (`settleTemplate` / `groupsMatchTemplate`). **Only while it is a draft**: a template is how each slot starts and a way to change them in bulk, so once initialised the template select is greyed out, the project editor has no Slots page, and editing one slot leaves the template alone.
- The suggestion pool (`projectPools`) holds suggestions waiting to be placed; a suggestion can be an option **once per project**.

### Reveal

- **A slot's reveal is a snapshot, held on the slot**: `slot._metadata.preview` is the card as it was posted — an `IPlaytestCard` whose own `_metadata.discord` carries the preview post's `messageUrl` and `lastSynced`, the same place any card keeps its post. Read it through `previewOf`, `previewUrlOf` and `previewSyncedAt`; `previewOf` ignores the empty object a client cache can be left holding after a withdrawal (RTK's merge cannot delete a key, and the server's removal arrives as `{}`).
- **Preview threads change only through the slot's Reveal / Update / Withdraw buttons and Initialise** — never because a card moved, was deleted or lost its place as the Favoured. The only automatic thing is a thread deleted in Discord clearing the slot's state. A card keeps only `_metadata.discord.previewUrl` (`CardDiscordMetadata`, cards only) — its closed thread, reopened if it is revealed again or handed to its initial card.
- **Which card is the revealed one** is `isPreviewedCard`: by its suggestion if it has one, else by when it was made. **Never by version or number**, which a move changes — the move route re-creates the card, and `create(..., keepCreation)` is what stops that stamping a fresh `created`. `slotReveal(options, preview)` answers with the revealed card still in the slot, or — once it has gone — the preview as a ghost, never both.
- **The ghost is two things.** While the revealed card is in the slot a ghost copy sits in a layer beneath it inside its `DraggableCard` (its own stacking context, so its badge can never draw over the card); lifting the card leaves it visibly behind. Once the card has left, the ghost becomes a pile entry in the place that card held, keyed apart from every card, which appears and goes with no animation. It is never counted among the slot's options.
- **Outdated** is `hasSameContent(card, preview, ["version"])` (`common/models/shared.ts`, beside `AUDIT_FIELDS`): the content, not timestamps, since a move rewrites those. `revealStanding` reports unchanged / changed / swapped for the planning thread's "Previewed as … · Unchanged since that reveal" footer.
- **The dragged card keeps its reveal badge** while it is, or would be, the revealed card of the slot beneath it, and fades it over any other.

### Discord

- A draft project gets a `{code}-planning` forum with a thread per slot, and reveal previews live in the card forum. Thread-closing texts are `PREVIEW_NOTICES` in `cardForum.ts`. A slot's Discord link and preview are written with `slots.setMetadata`, never by writing the slot back (see Shared Sync & Data Practices).

---

## Testing — deliberately absent, for now

**No package in this repository has a test framework.** That is a standing decision, not an oversight: nothing here is set up to run tests, and a feature branch is the wrong place to introduce one, since the first package to adopt a runner sets the pattern every other package copies. When testing arrives it should arrive as its own piece of work, covering the repo rather than whichever feature happened to want it first.

Two things are worth carrying into that work.

**Vitest is the runner to reach for.** The client already builds on Vite, so vitest shares its config and transform pipeline — including `vite-tsconfig-paths`, which is what resolves the `common/*` and `@/*` aliases. The repo is also ESM throughout (`"type": "module"` in the root and in `common/`), which jest still only supports experimentally. Adoption is per-package: a runner in `common/` obliges nothing of `client/` or `server/`, and touches neither `build` nor `lint`.

**`common/richText/` is the first thing that should get tests.** Its converters are pure string→string functions with no I/O, so they are the cheapest thing in the repo to cover and among the easiest to break silently — an escaping rule can be subtly wrong for months, and the only symptom is a Discord message rendering badly in a channel nobody is watching. Worth covering:

- **Escaping** — `2*3*4` must survive as text, `snake_case` must not italicise, and text inside `<code>` must not be escaped at all (a backslash renders literally there). Block markers (`#`, `>`, `-`, `1.`) escape only at the head of a line, so `issue #42` has to stay intact.
- **Icon spelling per target** — `[martell]` becomes the guild emoji on Discord, `House Martell` on Github and on a webhook that cannot render custom emoji, and stays `[martell]` in the pack JSON.
- **`truncateHtml` / `chunkHtml`** — a cut lands on a block boundary and closes whatever mark it interrupted, so a fragment can never leave a marker half-written.
- **The card text round trip** — `toThronetekiText(fromLegacy(text)) === text` for existing content. This one is load-bearing: `syncDataPullRequests` byte-compares generated pack JSON against the development branch to decide whether to commit, so any conversion drift rewrites every pack file on the next sync.

That last check wants real stored cards rather than fixtures, so it belongs as a verification pass inside the migration that converts them — a unit test cannot prove the absence of markup nobody anticipated.
