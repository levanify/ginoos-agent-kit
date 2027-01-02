# Changes

What changed for people who run Kit, or build a product with its packages. Earlier notes are in the
[releases of the old repository](https://github.com/levanify/agent-kit/releases).

## 0.3.2 (2 January 2027)

Agent Kit is now in the repository [ginoos-agent-kit](https://github.com/levanify/ginoos-agent-kit), together with all
products. New releases are there, under names such as `agent-kit-v1.2.3`. Older ones stay where they are. What Kit answers
stays the same. Start this version with the same settings, or 0.3.1 again to go back.

**Kit**

- An idle connection stays open for 250 seconds, which is longer than load balancers keep one. It was 5 seconds, and then a
  load balancer in front of Kit answered 502 now and then. When Kit stops, they close at once.
- When Kit takes too long to stop, the log names what it waited for.

**`@agent-kit/product` 0.3.0**, for products

- After an unexpected error in a change, the agent hears that nobody knows whether it was saved. Before, it heard that nothing was changed, which could be wrong.
- A mistake of the product has a short reference, which the answer and the log both show.
- New: `sendPublic` and `publicLookup` of `./effect/outbound`, for requests to addresses that users give. They refuse
  addresses inside your own network.
- New: `./effect/web-server` for a product that answers every request itself, `./programs` for other programs that have to end
  with yours, and `closing`, which gives the end of a service a name for the log.

**`@agent-kit/database` 0.3.0**, for products

- A connection that is lost in a part of a transaction is an error that you can catch. It ended the program before.
- A file that is saved while old ones are removed always stays.
- A dead job that cannot be noted does not hide later ones, and work that repeats goes on after any error.
- `DATABASE_POOL=0` ends the start. Before, every request waited ten seconds and failed.
- New: `asOwner`, for a part of a transaction with the rights of the connection.
