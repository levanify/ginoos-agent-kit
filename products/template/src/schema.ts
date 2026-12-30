/**
 * What a database goes through, oldest first. Databases in use have run these, so a released step never
 * changes: add a new one at the end. Every table begins with the organization that its rows belong to.
 */
export const STEPS: readonly string[] = [
  `CREATE TABLE notes(
     organization TEXT NOT NULL, note TEXT NOT NULL, revision INTEGER NOT NULL,
     PRIMARY KEY(organization, note)) STRICT;
   CREATE TABLE versions(
     organization TEXT NOT NULL, note TEXT NOT NULL, revision INTEGER NOT NULL,
     title TEXT NOT NULL, body TEXT NOT NULL, author TEXT NOT NULL, updated TEXT NOT NULL,
     PRIMARY KEY(organization, note, revision),
     FOREIGN KEY(organization, note) REFERENCES notes) STRICT;
   CREATE TABLE shares(
     organization TEXT NOT NULL, note TEXT NOT NULL, principal TEXT NOT NULL, role TEXT NOT NULL,
     PRIMARY KEY(organization, note, principal),
     FOREIGN KEY(organization, note) REFERENCES notes) STRICT;
   CREATE INDEX shared_with ON shares(organization, principal);
   CREATE TABLE receipts(
     organization TEXT NOT NULL, note TEXT NOT NULL, revision INTEGER NOT NULL,
     person TEXT NOT NULL, connection TEXT NOT NULL, change TEXT NOT NULL, digest TEXT NOT NULL,
     PRIMARY KEY(organization, person, connection, change),
     FOREIGN KEY(organization, note) REFERENCES notes) STRICT;`,
];
