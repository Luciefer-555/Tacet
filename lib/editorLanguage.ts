import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { StreamLanguage } from '@codemirror/language';
import { csharp } from '@codemirror/legacy-modes/mode/clike';
import { go } from '@codemirror/legacy-modes/mode/go';
import { javascript, typescript } from '@codemirror/legacy-modes/mode/javascript';
import type { Extension } from '@codemirror/state';

const JAVASCRIPT = StreamLanguage.define(javascript);
const TYPESCRIPT = StreamLanguage.define(typescript);
const GO = StreamLanguage.define(go);
const CSHARP = StreamLanguage.define(csharp);

/** The code editor's highlighting for a challenge language. */
export function editorLanguage(language: string): Extension[] {
  switch (language) {
    case 'python': return [python()];
    case 'java': return [java()];
    case 'c':
    case 'cpp': return [cpp()];
    case 'rust': return [rust()];
    case 'javascript': return [JAVASCRIPT];
    case 'typescript': return [TYPESCRIPT];
    case 'go': return [GO];
    case 'csharp': return [CSHARP];
    default: return [];
  }
}
