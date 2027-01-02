# @miso-agent-stack/controls

What the pages of our editors have in common, for React: buttons, asking for files, dialogs, and how all that looks.
Tables and Whiteboard are made with it. It knows no server, no language and no icon: each product passes its own.

```tsx
import { ChooseFiles, Form, partsWith, pressWith, Wrong } from "@miso-agent-stack/controls";

// Once, in one file of the product. An icon is one path in a square of 16 by 16.
export const { Icon, IconPress, Press } = pressWith({ plus: "M8 3v10M3 8h10" });
// Asked again each time something is drawn, so a new language shows at once.
export const { AgentKeys, CopyField, Dialog, Mishap } = partsWith(() => ({ close: say("Close"), /* ... */ }));

<Press says="Delete" whole="Delete Plans" look="danger" onPress={remove} />
<ChooseFiles says="Import a base" accept=".json" onFiles={([file]) => read(file)} />
```

```css
@import "@miso-agent-stack/controls/look.css"; /* first, and then the colours and what only this product has */
@import "@miso-agent-stack/controls/page.css"; /* only for a page of its own around the editor */
```

- `look.css` says at its top which colours and sizes the product sets on `.ao`.
- **The names of the classes stay.** Hosts style them, and so do the products.
- `Mishap` stands around a whole page. When the page breaks, it says that what was saved is still there.
- What only one product needs belongs to that product. Something comes here when a second one has the same.
