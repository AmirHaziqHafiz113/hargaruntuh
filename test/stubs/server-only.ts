// Test-only stand-in for Next.js's "server-only" package marker.
//
// Next resolves the bare specifier "server-only" to its own compiled shim
// (next/dist/compiled/server-only) via the "react-server" export condition,
// which is a no-op on the server build and a hard throw on the client
// build — that resolution happens inside Next's bundler, not through plain
// Node module resolution, so it is unavailable under Vitest. Every source
// file under test here runs on the server side by construction (they are
// never bundled into a Client Component), so aliasing to this empty module
// (see vitest.config.ts) is a faithful stand-in for the real "react-server"
// condition, not a bypass of what the marker actually guards against.
export {};
