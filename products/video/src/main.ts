/** `pnpm start`: Video with settings from the environment, until it is asked to stop. */
import { layer as peopleLayer } from "@agent-access/client/effect";
import { runProduct } from "@miso-agent-stack/product/effect/node";
import { Layer } from "effect";
import { listening } from "./listening.ts";

runProduct(listening(peopleLayer), Layer.empty);
