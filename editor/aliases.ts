import { resolve } from "path";

/** Shared by the build and the tests. */
export const aliases = [{ find: "@", replacement: resolve(__dirname, "lib") }];
