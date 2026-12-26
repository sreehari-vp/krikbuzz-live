// Set the runtime mode before importing server modules, which load and validate
// environment configuration during module initialization.
process.env.NODE_ENV = "production";
await import("./server.js");
