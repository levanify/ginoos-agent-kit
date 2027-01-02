import { HttpClient } from "effect/http";
export const planted = HttpClient.get("https://example.com");
