/** The film on the first page. A new film needs its picture and captions in public/ and changes here, and nowhere else. */
export interface Chapter {
  /** Seconds from the start. The first one is 0, and each is later than the one before. */
  at: number;
  title: string;
}
interface Film {
  src: string;
  /** Git does not keep the film. `pnpm film` takes it from this address, which never changes, and compares the checksum. */
  from: string;
  sha256: string;
  poster: string;
  captions: string;
  /** Change it with the files, so that nobody sees an old copy from their browser. */
  version: string;
  seconds: number;
  title: string;
  about: string;
  /** What is real in it, and what is not. */
  note: string;
  chapters: readonly Chapter[];
}

export const film: Film = {
  src: "/film.mp4",
  from: "https://raw.githubusercontent.com/levanify/agent-kit-docs/1be63ac6e58aa566e9f97e0d00c7c783c16988fb/public/film.mp4",
  sha256: "1500cd25d2babc0cd88ac38ef0c9adc6e94e9994c28453dda5c810187efa9895",
  poster: "/film.jpg",
  captions: "/launch.vtt",
  version: "020",
  seconds: 182.5,
  title: "One company, five agents",
  about:
    "Every team has its own agent, and none of them has met the others. Watch a company bring their work together on its own servers.",
  note: "The company and its people are invented. The product screens are recordings of the real products, and the setup is shortened. The voice is made with AI.",
  chapters: [
    { at: 0, title: "Every team has its own agent" },
    { at: 23.1, title: "The price changes" },
    { at: 46, title: "Two questions" },
    { at: 64, title: "One kitchen for all" },
    { at: 98.3, title: "The price changes again" },
    { at: 121.9, title: "Who can open what" },
    { at: 142.7, title: "Your own exam for models" },
    { at: 166.5, title: "A new agent starts work" },
  ],
};

/** 368 is "6:08". */
export const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
