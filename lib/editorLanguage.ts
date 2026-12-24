import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import type { Extension } from '@codemirror/state';

/** The code editor's highlighting for a challenge language. */
export function editorLanguage(language: string): Extension[] {
  switch (language) {
    case 'python': return [python()];
    case 'java': return [java()];
    case 'c':
    case 'cpp': return [cpp()];
    case 'rust': return [rust()];
    default: return [];
  }
}
