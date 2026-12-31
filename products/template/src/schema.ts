/**
 * What a database goes through, oldest first. Databases in use have run these, so a released step never
 * changes: add a new one at the end. Every table begins with the organization that its rows belong to.
 */
export const STEPS: readonly string[] = [
  // `folded` is the title without capitals and accents, for the search.
  `CREATE TABLE notes(
     organization text NOT NULL, note text NOT NULL, revision integer NOT NULL,
     PRIMARY KEY(organization, note));
   CREATE TABLE versions(
     organization text NOT NULL, note text NOT NULL, revision integer NOT NULL,
     title text NOT NULL, folded text NOT NULL, body text NOT NULL, author text NOT NULL,
     updated text COLLATE "C" NOT NULL,
     PRIMARY KEY(organization, note, revision),
     FOREIGN KEY(organization, note) REFERENCES notes);
   CREATE TABLE shares(
     organization text NOT NULL, note text NOT NULL, principal text NOT NULL, role text NOT NULL,
     PRIMARY KEY(organization, note, principal),
     FOREIGN KEY(organization, note) REFERENCES notes);
   CREATE INDEX shared_with ON shares(organization, principal);
   CREATE TABLE receipts(
     organization text NOT NULL, note text NOT NULL, revision integer NOT NULL,
     person text NOT NULL, connection text NOT NULL, change text NOT NULL, print text NOT NULL,
     PRIMARY KEY(organization, person, connection, change),
     FOREIGN KEY(organization, note) REFERENCES notes);`,
];
