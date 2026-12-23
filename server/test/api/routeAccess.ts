import Permission from "common/models/permissions";
import { Method } from "../routes";

// A project which exists, for routes that load their project before checking permission, and one which never does,
// so a request let through by the permission check finds nothing to change
export const SEEDED_PROJECT = 1;
export const MISSING_PROJECT = 98;

export type Access =
    | { kind: "all"; permissions: Permission[] }
    | { kind: "any"; permissions: Permission[] }
    | { kind: "signedIn" }
    | { kind: "custom"; reason: string };

export interface RouteAccess {
    method: Method;
    path: string;
    access: Access;
    params?: Record<string, string | number>;
}

const needs = (...permissions: Permission[]): Access => ({ kind: "all", permissions });
const anyOf = (...permissions: Permission[]): Access => ({ kind: "any", permissions });
const signedIn: Access = { kind: "signedIn" };
const custom = (reason: string): Access => ({ kind: "custom", reason });

const route = (
    method: Method,
    path: string,
    access: Access,
    params?: Record<string, string | number>
): RouteAccess => ({ method, path: `/api/v1${path}`, access, params });

const seeded = { project: SEEDED_PROJECT };

// What each route asks of the caller before it does anything. "signedIn" routes admit anyone with a session, and
// anything finer is decided against the record they load; "custom" routes decide from the request itself, and are
// covered by their own tests
export const routeAccess: RouteAccess[] = [
    route("POST", "/login", signedIn),
    route("POST", "/logout", signedIn),

    route("GET", "/artists/", needs(Permission.READ_ARTISTS)),
    route("GET", "/artists/:id", needs(Permission.READ_ARTISTS)),
    route("POST", "/artists/", needs(Permission.EDIT_ARTISTS)),
    route("PATCH", "/artists/:id", needs(Permission.EDIT_ARTISTS)),
    route("DELETE", "/artists/:id", needs(Permission.EDIT_ARTISTS)),

    route("GET", "/broadcast/", custom("a server-sent event stream, held open")),
    route("GET", "/broadcast/progress", custom("a server-sent event stream, held open")),

    // READ_LATEST_CARDS also suffices when every filter asks only for latest cards
    route("GET", "/cards/", needs(Permission.READ_CARDS)),
    route("GET", "/cards/:project", needs(Permission.READ_PROJECTS, Permission.READ_CARDS), seeded),
    route("GET", "/cards/:project/:number", needs(Permission.READ_PROJECTS, Permission.READ_CARDS), seeded),
    route("GET", "/cards/:project/:number/:version", needs(Permission.READ_PROJECTS, Permission.READ_CARDS), seeded),
    route(
        "GET",
        "/cards/:project/:number/:version/previous",
        needs(Permission.READ_PROJECTS, Permission.READ_CARDS),
        seeded
    ),
    route("PUT", "/cards/:project/:number/draft", custom("decided against the draft it loads")),
    route("POST", "/cards/:project/:number/options", needs(Permission.CREATE_CARDS)),
    route("DELETE", "/cards/:project/:number/draft/:version?", needs(Permission.DELETE_CARDS)),
    route("POST", "/cards/:project/:number/:version/sync/:type", needs(Permission.SYNC_CARD_IMAGES), {
        type: "image"
    }),
    route("POST", "/cards/:project/:number/:version/sync/:type", needs(Permission.SYNC_CARD_DISCORD), {
        type: "discord"
    }),
    route("POST", "/cards/:project/:number/:version/sync/:type", needs(Permission.SYNC_CARD_GITHUB), {
        type: "github"
    }),
    route("POST", "/cards/:project/:number/:version/move", needs(Permission.EDIT_CARDS)),

    route("GET", "/decks/", needs(Permission.READ_DECKS)),
    route("GET", "/decks/:identifier", needs(Permission.READ_DECKS)),
    route("POST", "/decks/", needs(Permission.CREATE_DECKS)),
    route("POST", "/decks/:identifier/refresh", needs(Permission.EDIT_DECKS)),

    // The impersonator's own permissions count, never those of whoever they are viewing as
    route("POST", "/impersonation/role/:roleId", needs(Permission.IMPERSONATE_ROLE)),
    route("POST", "/impersonation/user/:discordId", needs(Permission.IMPERSONATE_USER)),
    route("POST", "/impersonation/stop", signedIn),

    route("GET", "/integrations/", signedIn),
    route("POST", "/integrations/", needs(Permission.CREATE_INTEGRATIONS)),
    route("PUT", "/integrations/:id", signedIn),
    route("POST", "/integrations/:id/token", signedIn),
    route("DELETE", "/integrations/:id", needs(Permission.DELETE_INTEGRATIONS)),

    route("GET", "/logs/", needs(Permission.READ_LOGS)),

    route("GET", "/packs/:project/development", needs(Permission.READ_PROJECTS, Permission.READ_CARDS), seeded),
    route("GET", "/packs/:project/release/:code", needs(Permission.READ_PROJECTS, Permission.READ_CARDS), seeded),

    route("GET", "/playtesting-updates/", needs(Permission.READ_PLAYTESTING_UPDATES)),
    route("GET", "/playtesting-updates/:project/:version", needs(Permission.READ_PLAYTESTING_UPDATES), {
        version: 1
    }),
    route("POST", "/playtesting-updates/:project", needs(Permission.CREATE_PLAYTESTING_UPDATES)),
    route("GET", "/playtesting-updates/:project/:version/cards", needs(Permission.READ_PLAYTESTING_UPDATES), {
        version: 1
    }),
    route("GET", "/playtesting-updates/:project/:version/print-sheet", needs(Permission.READ_PLAYTESTING_UPDATES), {
        version: 1
    }),
    route("GET", "/playtesting-updates/:project/:version/implemented", needs(Permission.READ_PLAYTESTING_UPDATES), {
        version: 1
    }),
    route(
        "POST",
        "/playtesting-updates/:project/:version/sync/discord",
        needs(Permission.SYNC_PLAYTESTINGUPDATE_DISCORD),
        { version: 1 }
    ),
    route(
        "POST",
        "/playtesting-updates/:project/:version/sync/github/:type",
        needs(Permission.SYNC_PLAYTESTINGUPDATE_GITHUB_CODE),
        { version: 1, type: "code" }
    ),

    // Lists only what the caller may see, so anyone signed in gets an answer
    route("GET", "/projects/", signedIn),
    route("GET", "/projects/:project", needs(Permission.READ_PROJECTS), seeded),
    route("GET", "/projects/:project/stats", needs(Permission.READ_STATS_PROJECT)),
    route("GET", "/projects/:project/progress", needs(Permission.READ_STATS_PROJECT)),
    route("POST", "/projects/", needs(Permission.CREATE_PROJECTS)),
    route("POST", "/projects/:project/initialise", needs(Permission.INITIALISE_PROJECTS)),
    route("PUT", "/projects/:project", needs(Permission.EDIT_PROJECTS)),
    route("DELETE", "/projects/:project", needs(Permission.DELETE_PROJECTS)),
    route("POST", "/projects/:project/archive", needs(Permission.ARCHIVE_PROJECTS)),
    route("POST", "/projects/:project/sync/data", needs(Permission.SYNC_PROJECT_GITHUB_DATA)),
    route("POST", "/projects/:project/sync/:type", needs(Permission.SYNC_CARD_IMAGES), { type: "image" }),
    route(
        "POST",
        "/projects/:project/sync/:type",
        anyOf(Permission.SYNC_CARD_DISCORD, Permission.READ_DISCORD_PLANNING_FORUM),
        { type: "discord" }
    ),
    route("POST", "/projects/:project/sync/:type", needs(Permission.SYNC_CARD_GITHUB), { type: "github" }),

    route("GET", "/projects/:project/pool/", needs(Permission.CREATE_CARDS)),
    route("PUT", "/projects/:project/pool/:suggestion", needs(Permission.CREATE_CARDS)),
    route("DELETE", "/projects/:project/pool/:suggestion", needs(Permission.CREATE_CARDS)),

    route("POST", "/projects/:project/releases/", needs(Permission.CREATE_RELEASES)),
    route("PATCH", "/projects/:project/releases/reorder", needs(Permission.EDIT_RELEASES)),
    route("PUT", "/projects/:project/releases/:code", needs(Permission.EDIT_RELEASES)),
    route("GET", "/projects/:project/releases/progress", needs(Permission.READ_STATS_RELEASE)),
    route("POST", "/projects/:project/releases/:code/publish", needs(Permission.EDIT_RELEASES)),
    route("DELETE", "/projects/:project/releases/:code", needs(Permission.DELETE_RELEASES)),

    route("GET", "/projects/:project/slots/", needs(Permission.READ_SLOTS)),
    route("GET", "/projects/:project/slots/artworks", needs(Permission.READ_ARTWORKS)),
    route("GET", "/projects/:project/slots/refinements", needs(Permission.READ_REFINEMENT)),
    route("GET", "/projects/:project/slots/:slot", needs(Permission.READ_SLOTS)),
    route("GET", "/projects/:project/slots/:slot/artwork", needs(Permission.READ_ARTWORKS)),
    route("GET", "/projects/:project/slots/:slot/refinement", needs(Permission.READ_REFINEMENT)),
    route("PATCH", "/projects/:project/slots/:slot", needs(Permission.EDIT_SLOTS)),
    route("PUT", "/projects/:project/slots/:slot/options", needs(Permission.EDIT_SLOTS)),
    route("PUT", "/projects/:project/slots/:slot/preferences", needs(Permission.EDIT_SLOTS)),
    route("PATCH", "/projects/:project/slots/:slot/artwork", needs(Permission.EDIT_ARTWORKS)),
    route("PATCH", "/projects/:project/slots/:slot/design/status", needs(Permission.APPROVE_CARD_DESIGN)),
    route("PATCH", "/projects/:project/slots/:slot/design/checks", needs(Permission.SUBMIT_RELEASE_CHECK)),
    route("GET", "/projects/:project/slots/:slot/design/checks/summary", needs(Permission.READ_RELEASE_CHECKS)),
    route("POST", "/projects/:project/slots/:slot/inquiries", needs(Permission.RAISE_INQUIRIES)),
    // Raising an inquiry admits its author; editing or deleting somebody else's is checked once it loads
    route(
        "PUT",
        "/projects/:project/slots/:slot/inquiries/:inquiry",
        anyOf(Permission.EDIT_INQUIRIES, Permission.RAISE_INQUIRIES)
    ),
    route(
        "DELETE",
        "/projects/:project/slots/:slot/inquiries/:inquiry",
        anyOf(Permission.DELETE_INQUIRIES, Permission.RAISE_INQUIRIES)
    ),
    route("PATCH", "/projects/:project/slots/:slot/inquiries/:inquiry/resolution", needs(Permission.RESOLVE_INQUIRIES)),
    route(
        "DELETE",
        "/projects/:project/slots/:slot/inquiries/:inquiry/resolution",
        needs(Permission.RESOLVE_INQUIRIES)
    ),
    route("PUT", "/projects/:project/slots/:slot/inquiries/:inquiry/no-change", needs(Permission.RESOLVE_INQUIRIES)),
    route("DELETE", "/projects/:project/slots/:slot/inquiries/:inquiry/no-change", needs(Permission.RESOLVE_INQUIRIES)),
    route("POST", "/projects/:project/slots/:slot/inquiries/:inquiry/discussion", needs(Permission.RAISE_INQUIRIES)),
    route("POST", "/projects/:project/slots/:slot/discussion", needs(Permission.CREATE_CARDS)),
    route("POST", "/projects/:project/slots/:slot/reveal", needs(Permission.REVEAL_DRAFT_CARDS)),
    route("DELETE", "/projects/:project/slots/:slot/reveal", needs(Permission.REVEAL_DRAFT_CARDS)),
    route("PATCH", "/projects/:project/slots/:slot/refinement/check", needs(Permission.SUBMIT_REFINEMENT_CHECK)),
    route("DELETE", "/projects/:project/slots/:slot/refinement/check", needs(Permission.SUBMIT_REFINEMENT_CHECK)),
    route("PATCH", "/projects/:project/slots/:slot/faq", needs(Permission.EDIT_FAQ)),
    route("GET", "/projects/:project/slots/:slot/progress", needs(Permission.READ_STATS_SLOT)),
    route("PATCH", "/projects/:project/slots/:slot/release", needs(Permission.EDIT_SLOTS, Permission.EDIT_RELEASES)),

    route("POST", "/render/", needs(Permission.RENDER_CARDS)),
    route("GET", "/render/job", signedIn),

    route("GET", "/reviews/", needs(Permission.READ_REVIEWS)),
    route("GET", "/reviews/:project/:number/:version/:reviewer", needs(Permission.READ_REVIEWS)),
    // Only a reviewer's own review of a latest card, unless they hold EDIT_REVIEWS - checked against the body
    route("POST", "/reviews/", needs(Permission.MAKE_REVIEWS)),
    route(
        "PUT",
        "/reviews/:project/:number/:version/:reviewer",
        anyOf(Permission.EDIT_REVIEWS, Permission.MAKE_REVIEWS)
    ),
    route(
        "DELETE",
        "/reviews/:project/:number/:version/:reviewer",
        anyOf(Permission.DELETE_REVIEWS, Permission.MAKE_REVIEWS)
    ),
    route("POST", "/reviews/:project/:number/:version/:reviewer/sync/:type", needs(Permission.SYNC_REVIEW_DISCORD), {
        type: "discord"
    }),

    route("GET", "/roles/", needs(Permission.READ_ROLES)),
    route("POST", "/roles/me/playtesting-team", needs(Permission.ASSIGN_OWN_PLAYTESTING_ROLE)),
    route("PUT", "/roles/:discordId", needs(Permission.EDIT_ROLES)),

    route("GET", "/settings/:type", needs(Permission.READ_SUGGESTIONS), { type: "suggestions" }),
    route("PATCH", "/settings/:type", needs(Permission.EDIT_SETTINGS_SUGGESTIONS), { type: "suggestions" }),

    route("GET", "/stats/", needs(Permission.READ_STATS_GLOBAL)),

    route("GET", "/suggestions/", needs(Permission.READ_SUGGESTIONS)),
    route("GET", "/suggestions/feed", needs(Permission.READ_SUGGESTIONS)),
    route("GET", "/suggestions/stats/plot-median", needs(Permission.READ_SUGGESTIONS)),
    route("GET", "/suggestions/filter-options", needs(Permission.READ_SUGGESTIONS)),
    route("GET", "/suggestions/migrate/:threadId", needs(Permission.MAKE_SUGGESTIONS)),
    route("POST", "/suggestions/migrate/:threadId", needs(Permission.MAKE_SUGGESTIONS)),
    route("GET", "/suggestions/:id", needs(Permission.READ_SUGGESTIONS)),
    // Making suggestions admits their author; anybody else's is checked once it loads
    route("GET", "/suggestions/:id/thread-matches", anyOf(Permission.EDIT_SUGGESTIONS, Permission.MAKE_SUGGESTIONS)),
    route("POST", "/suggestions/", needs(Permission.MAKE_SUGGESTIONS)),
    route("PUT", "/suggestions/:id/draft", anyOf(Permission.EDIT_SUGGESTIONS, Permission.MAKE_SUGGESTIONS)),
    route("PUT", "/suggestions/:id", anyOf(Permission.EDIT_SUGGESTIONS, Permission.MAKE_SUGGESTIONS)),
    route("POST", "/suggestions/:id/reaction", needs(Permission.READ_SUGGESTIONS)),
    route("DELETE", "/suggestions/:id/reaction", needs(Permission.READ_SUGGESTIONS)),
    route("POST", "/suggestions/:id/approve", needs(Permission.APPROVE_SUGGESTIONS)),
    route("DELETE", "/suggestions/:id/approve", needs(Permission.APPROVE_SUGGESTIONS)),
    route("POST", "/suggestions/:id/sync/discord", needs(Permission.SYNC_SUGGESTIONS_DISCORD)),
    route("GET", "/suggestions/:id/card-matches", needs(Permission.MANAGE_SUGGESTIONS_ARCHIVE)),
    route("POST", "/suggestions/:id/developed-as", needs(Permission.MANAGE_SUGGESTIONS_ARCHIVE)),
    // Each suggestion in the batch is checked against the action asked of it
    route("POST", "/suggestions/bulk", needs(Permission.READ_SUGGESTIONS)),
    route("DELETE", "/suggestions/:id", anyOf(Permission.DELETE_SUGGESTIONS, Permission.MAKE_SUGGESTIONS)),

    route("GET", "/users/me", signedIn),
    // READ_USER also suffices for a lookup by id
    route("GET", "/users/", needs(Permission.READ_USERS)),
    route("GET", "/users/:discordId", anyOf(Permission.READ_USER, Permission.READ_USERS)),
    route("PUT", "/users/:discordId", needs(Permission.EDIT_USERS))
];
