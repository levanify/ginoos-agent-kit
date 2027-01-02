import { keepPageFiles, type PageFiles, type WorkerScope } from "./page-files.ts";

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the build puts `pageFiles` before this
const worker = globalThis as unknown as WorkerScope & { readonly pageFiles: PageFiles };
keepPageFiles(worker, worker.pageFiles);
