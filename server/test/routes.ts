import { Express } from "express";

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface MountedRoute {
    method: Method;
    path: string;
}

interface Layer {
    route?: { path: string; methods: Record<string, boolean> };
    name: string;
    handle: { stack?: Layer[] };
    regexp: RegExp & { fast_slash?: boolean };
    keys: { name: string }[];
}

// Express 4 keeps a mounted router's path only as the regexp it compiled, so it is read back from that
function mountPath(layer: Layer) {
    if (layer.regexp.fast_slash) {
        return "";
    }
    let index = 0;
    return layer.regexp.source
        .replace(/^\^/, "")
        .replace(/\\\/\?\(\?=\\\/\|\$\)$/, "")
        .replace(/\(\?:\\\/\(\[\^\\?\/\]\+\?\)\)/g, () => `/:${layer.keys[index++].name}`)
        .replace(/\\\//g, "/");
}

function collect(stack: Layer[], prefix: string, routes: MountedRoute[]) {
    for (const layer of stack) {
        if (layer.route) {
            const methods = Object.keys(layer.route.methods).filter((method) => method !== "_all");
            methods.forEach((method) =>
                routes.push({ method: method.toUpperCase() as Method, path: prefix + layer.route.path })
            );
        } else if (layer.name === "router" && layer.handle.stack) {
            collect(layer.handle.stack, prefix + mountPath(layer), routes);
        }
    }
}

// Every route the app serves, as method and the path it was declared with (eg. /api/v1/projects/:project)
export function mountedRoutes(app: Express): MountedRoute[] {
    const routes: MountedRoute[] = [];
    collect((app as unknown as { _router: { stack: Layer[] } })._router.stack, "", routes);
    return routes;
}
