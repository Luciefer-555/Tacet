/** What the editor holds when a challenge has no starting code of its own. */
export const FALLBACK_STARTER: Record<string, string> = {
  python: "import sys\n\n# Write your solution here\n",
  java: "public class Main {\n    public static void main(String[] args) {\n        // Write your solution here\n    }\n}\n",
  c: "#include <stdio.h>\n\nint main(void) {\n    // Write your solution here\n    return 0;\n}\n",
  cpp: "#include <iostream>\nusing namespace std;\n\nint main() {\n    // Write your solution here\n    return 0;\n}\n",
  rust: "use std::io::{self, Read};\n\nfn main() {\n    let mut input = String::new();\n    io::stdin().read_to_string(&mut input).unwrap();\n    // Write your solution here\n}\n",
  javascript: "const input = require('fs').readFileSync(0, 'utf8');\n\n// Write your solution here\n",
  typescript: "import * as fs from \"fs\";\n\nconst input: string = fs.readFileSync(0, \"utf8\");\n\n// Write your solution here\n",
  go: "package main\n\nimport (\n\t\"fmt\"\n\t\"io\"\n\t\"os\"\n)\n\nfunc main() {\n\tinput, _ := io.ReadAll(os.Stdin)\n\t_ = input // Write your solution here\n\tfmt.Print(\"\")\n}\n",
  csharp: "using System;\n\nclass Program\n{\n    static void Main()\n    {\n        string input = Console.In.ReadToEnd();\n        // Write your solution here\n    }\n}\n",
}
