CREATE TABLE projects (
 org TEXT NOT NULL, project TEXT NOT NULL, snapshot TEXT NOT NULL,
 PRIMARY KEY(org, project));
CREATE TABLE inbox(
 id INTEGER PRIMARY KEY, org TEXT NOT NULL, recipient TEXT NOT NULL,
 notice TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0);
CREATE INDEX inbox_by_recipient ON inbox(org,recipient,id);
CREATE TABLE outcomes(
 id INTEGER PRIMARY KEY,org TEXT NOT NULL,actor TEXT NOT NULL,connection TEXT,
 trace TEXT,operation TEXT NOT NULL,revision INTEGER,at TEXT NOT NULL);
CREATE TABLE history(
 org TEXT NOT NULL,project TEXT NOT NULL, revision INTEGER NOT NULL,
 token TEXT, payload TEXT, event TEXT NOT NULL,
 PRIMARY KEY(org,project,revision),UNIQUE(org,project,token));
INSERT INTO history VALUES('red','WEB',1,'["a",null,"first"]','{"project":"WEB","expectedRevision":0,"requestId":"first","edits":[{"type":"createProject","name":"Website"},{"type":"saveCycle","cycle":{"id":"1","name":"One","start":"2026-01-01","end":"2026-01-10"}},{"type":"saveView","view":{"name":"Mine","filter":{"assignee":"b"}}},{"type":"create","fields":{"title":"Old","assignee":"b","cycle":"1","references":["kitref.v1.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]}}]}','{"revision":1,"author":{"id":"a","name":"Ana"},"at":"2026-12-30T15:12:48.685Z","edits":[{"action":{"type":"createProject","name":"Website"}},{"action":{"type":"saveCycle","cycle":{"id":"1","name":"One","start":"2026-01-01","end":"2026-01-10"}}},{"action":{"type":"saveView","view":{"name":"Mine","filter":{"assignee":"b"}}}},{"action":{"type":"create","fields":{"title":"Old","assignee":"b","cycle":"1","references":["kitref.v1.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]}},"task":"WEB-1"}]}');
INSERT INTO history VALUES('red','WEB',2,'["b","con_1","second"]','{"project":"WEB","expectedRevision":1,"requestId":"second","edits":[{"type":"comment","task":"WEB-1","body":"Hi"},{"type":"move","task":"WEB-1","column":"doing"}]}','{"revision":2,"author":{"id":"b","name":"Ben","agent":{"id":"con_1","name":"Planner"}},"at":"2026-12-30T15:12:48.687Z","edits":[{"action":{"type":"comment","task":"WEB-1","body":"Hi"},"task":"WEB-1"},{"action":{"type":"move","task":"WEB-1","column":"doing"},"task":"WEB-1"}]}');
INSERT INTO inbox VALUES(1,'red','b','{"at":"2026-12-30T15:12:48.685Z","author":{"id":"a","name":"Ana"},"task":"WEB-1","title":"Old","reason":"assigned"}',0);
INSERT INTO inbox VALUES(2,'red','a','{"at":"2026-12-30T15:12:48.687Z","author":{"id":"b","name":"Ben","agent":{"id":"con_1","name":"Planner"}},"task":"WEB-1","title":"Old","reason":"comment"}',0);
INSERT INTO inbox VALUES(3,'red','a','{"at":"2026-12-30T15:12:48.687Z","author":{"id":"b","name":"Ben","agent":{"id":"con_1","name":"Planner"}},"task":"WEB-1","title":"Old","reason":"moved"}',0);
INSERT INTO outcomes VALUES(1,'red','a',NULL,NULL,'commit',1,'2026-12-30T15:12:48.686Z');
INSERT INTO outcomes VALUES(2,'red','b','con_1','00000000-0000-4000-8000-000000000000','commit',2,'2026-12-30T15:12:48.687Z');
INSERT INTO projects VALUES('red','WEB','{"key":"WEB","owner":"a","name":"Website","description":"","archived":false,"revision":2,"columns":[{"id":"backlog","name":"Backlog","stage":"backlog","limit":null},{"id":"todo","name":"To do","stage":"todo","limit":null},{"id":"doing","name":"In progress","stage":"active","limit":null},{"id":"review","name":"In review","stage":"active","limit":null},{"id":"done","name":"Done","stage":"done","limit":null}],"tasks":[{"id":"WEB-1","archived":false,"reporter":"a","created":"2026-12-30T15:12:48.685Z","updated":"2026-12-30T15:12:48.687Z","started":"2026-12-30T15:12:48.687Z","completed":null,"column":"doing","description":"","kind":"task","priority":"none","assignee":"b","start":null,"due":null,"estimate":null,"labels":[],"checklist":[],"parent":null,"blockedBy":[],"cycle":"1","links":[],"comments":[{"author":{"id":"b","name":"Ben","agent":{"id":"con_1","name":"Planner"}},"at":"2026-12-30T15:12:48.687Z","body":"Hi"}],"title":"Old","references":["kitref.v1.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]}],"cycles":[{"id":"1","name":"One","start":"2026-01-01","end":"2026-01-10"}],"views":[{"name":"Mine","filter":{"assignee":"b"}}]}');
