// Import Prism core and set manual mode before loading any grammars
import Prism from "prismjs";

Prism.manual = true;

// Import grammars in dependency order
// markup, css, and clike are standalone
import "prismjs/components/prism-markup";
import "prismjs/components/prism-css";
import "prismjs/components/prism-clike";

// javascript depends on clike
import "prismjs/components/prism-javascript";

// typescript depends on javascript
import "prismjs/components/prism-typescript";

// python is standalone
import "prismjs/components/prism-python";

// java depends on clike
import "prismjs/components/prism-java";

// c depends on clike
import "prismjs/components/prism-c";

// cpp depends on c
import "prismjs/components/prism-cpp";

// go depends on clike
import "prismjs/components/prism-go";

// rust depends on clike
import "prismjs/components/prism-rust";

// sql is standalone
import "prismjs/components/prism-sql";

// Yaml 
import "prismjs/components/prism-yaml";

// JSON
import "prismjs/components/prism-json";

export { Prism };
