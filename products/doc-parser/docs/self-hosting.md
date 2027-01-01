# Running it yourself

## The three parts

| Part | What it does | Memory | CPU | How many |
|---|---|---|---|---|
| `api` | Takes files, gives results. Holds no models. | 1.5 GB in use, limit 3 GB | little | 1, or 2 to stay up while one restarts |
| `queue` | Redis. Files wait here in memory. | 2.5 times the size of the files that wait | little | 1 |
| `worker` | Reads one file at a time. Holds the models. | 1.3 GB idle, 2.7 GB on a 60-page PDF, limit 6 GB | all you give it | **this is what you scale** |

## How fast it is

Measured with version 1.43.0 on one machine with 4 shared CPU cores, 2 threads for each worker, no GPU:

| What | Workers | Time |
|---|---|---|
| A 60-page PDF with text | 1 | 85 s, so about 1.4 s a page |
| 24 PDFs of 2 pages, sent at once | 1 | 109 s |
| 24 PDFs of 2 pages, sent at once | 2 | 72 s |

Two workers were 1.5 times as fast, not twice, because they shared 4 cores with everything else. On cores of their own, workers do not get in each other's way: they share only the queue. We have not measured a large cluster. Before you count on a number, run your own files through it.

A first estimate: `workers = pages an hour x seconds a page / 3600`. For 10,000 pages an hour at 1.4 s a page, that is 4 workers.

## Growing

1. **More files at a time: more workers.** `docker compose up -d --scale worker=4`, or `replicas` on Kubernetes.
2. **Let it grow by itself.** `deploy/kubernetes/autoscale.yaml` uses [KEDA](https://keda.sh) to add workers when files wait. It looks at the length of the queue. CPU is no good sign: a worker with one file uses all its CPU whether one more waits or a thousand.
3. **One file faster: more CPU for each worker**, up to about 4 cores, or a GPU. For an NVIDIA GPU (driver 580 or newer), give the workers the image `docling-serve-cu13` of the same version in place of `docling-serve-cpu`. We have not tried one.
4. **One huge file over several workers**, or a fair share for each tenant: the `ray` engine. See [design.md](design.md).
5. **More than about 10 workers:** raise `DOCLING_SERVE_ENG_RQ_REDIS_MAX_CONNECTIONS` from the 100 set here to 150 or 200, as Docling advises.

**The queue is the part to watch.** Every waiting file is held in its memory: 20 files of 5 MB took 252 MB. With the 2 GB it is given here, about 800 MB of files can wait. When it is full it refuses new files, and clients wait and try again. The client helps: each one sends only 4 files at a time (`atOnce`) and keeps the rest.

`GET /metrics` needs no key and tells Prometheus how many files wait (`rq_jobs{status="JobStatus.QUEUED"}`) and how many workers there are. Alert when files wait and no worker is there.

## When something fails

All of these were tried on a running service, except where it says otherwise.

| What happens | What follows |
|---|---|
| A worker is killed in the middle of a file | After about a minute the file counts as failed. The client sends it again and another worker reads it. A 60-page file took 203 s in place of 85 s. |
| A worker is asked to stop, as in a deploy | It finishes its file and leaves. Give it time: 15 minutes in `compose.yaml`, an hour on Kubernetes. |
| There are two API copies | A file sent to one can be followed and fetched at the other. No sticky sessions needed. |
| A file is cut off, empty or not what its name says | The client throws `unreadable`. The worker goes on. |
| A file breaks something in Docling that it does not expect, such as an `.ods` with an undefined entity | The service says the same as for a worker that was lost. The client sends the file three times and throws `unavailable`. So give up on a file after some tries of your own. |
| The queue restarts | Tasks are gone, and clients send their files again. (Covered by a test of the client, not tried live.) |
| A file takes for ever | It is stopped after 2 hours (`DOC_PARSER_MAX_SECONDS`). (From Docling's documentation, not tried.) |

## Safety

Documents come from strangers, so a worker is treated as a program that may be taken over.

- Workers have no way to the internet. Compose uses an internal network, Kubernetes a network policy. Check that your cluster enforces those policies: some do not.
- The service takes files from the request only, and never fetches an address someone names. Docling's setting for this does not cover every request, so the closed network is what really holds.
- A small file can unfold into a huge one. Docling refuses archives and pictures that are too large, a worker has a memory limit, and the client takes at most 200 MB of text. Every kind of hostile file that we know is in `packages/client/test/hostile.ts`, and CI sends all of them to the real service.
- No container has more rights than it needs, and none runs as root.
- There is one key, for all who use it. Do not put the API on the internet. If products are in other networks, put TLS in front.
- Files are in the memory of the queue while they wait, and results until they are fetched. Nothing is written to disk by the queue.

## Settings

These go in `.env` and are for Compose. On Kubernetes, the same things are set in `deploy/kubernetes/`: `kustomization.yaml` for the service, and the CPU and memory in `worker.yaml` and `queue.yaml`.

| Setting | Default | |
|---|---|---|
| `DOC_PARSER_KEY` | none, required | What clients send |
| `DOC_PARSER_WORKERS` | 1 | |
| `DOC_PARSER_WORKER_CPUS` | 4 | Also the number of threads. Threads without cores make it slower. |
| `DOC_PARSER_WORKER_MEMORY` | 6g | |
| `DOC_PARSER_QUEUE_MEMORY` | 2gb | See above |
| `DOC_PARSER_MAX_BYTES` | 209715200 | The largest file, 200 MB |
| `DOC_PARSER_MAX_SECONDS` | 7200 | The longest one file may take |

All of Docling's own settings work too: [its list](https://github.com/docling-project/docling-serve/blob/main/docs/configuration.md).

## A new version of Docling

Change the tag in `compose.yaml` and `deploy/kubernetes/kustomization.yaml`, and let CI run the real service. Replace the workers and the API together: a task is written by one and read by the other.
