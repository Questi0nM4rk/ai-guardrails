// The languages qsm-stack checks, in the order every list of them follows. A language is one
// directory beside this file and one line here; the engine reads languages from nowhere else.

import { docs } from "./docs/index.ts";
import { dotnet } from "./dotnet/index.ts";
import { fish } from "./fish/index.ts";
import { go } from "./go/index.ts";
import { multi } from "./multi/index.ts";
import { py } from "./py/index.ts";
import { rust } from "./rust/index.ts";
import { shell } from "./shell/index.ts";
import { ts } from "./ts/index.ts";
import { zsh } from "./zsh/index.ts";

export const MODULES = [docs, multi, ts, py, dotnet, shell, zsh, fish, rust, go] as const;
