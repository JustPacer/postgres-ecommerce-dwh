# ✎ Advanced Markdown Editor Demo

Welcome to the **Local Markdown Editor**! This is a demo file designed to showcase the offline features supported by the editor.

Click on any line or block to view and edit its raw Markdown source. Click outside or move the cursor to re-render it.

---

## 1. LaTeX Math Formulas

### Inline Math
The energy-mass equivalence is expressed as $E = mc^2$.
Or a more complex inline formula: $\sum_{i=1}^n x_i = \bar{x} \cdot n$.

### Block Math
$$\int_{-\infty}^{\infty} e^{-x^2} dx = \sqrt{\pi}$$

$$\mathbf{A} = \begin{pmatrix} a & b \\ c & d \end{pmatrix}$$

---

## 2. Mermaid Diagrams
Here is a flowchart rendered locally using Mermaid.js:

```mermaid
graph TD;
    A[Start Editing] --> B{Choose Block};
    B -->|Text Line| C[Render with markdown-it];
    B -->|LaTeX block| D[Render with KaTeX];
    B -->|Mermaid block| E[Render with Mermaid.js];
    C --> F[Obsidian-style Live Preview];
    D --> F;
    E --> F;
    F --> G[Save File (Ctrl+S)];
```

And a sequence diagram:

```mermaid
sequenceDiagram
    User->>Editor: Click Block
    Editor->>User: Show Raw Markdown
    User->>Editor: Type Changes
    User->>Editor: Click Away / Navigate
    Editor->>Parser: Preprocess & Parse
    Parser->>Editor: Render Rich HTML
```

---

## 3. Syntax Highlighting
Fenced code blocks are highlighted using Highlight.js.

### JavaScript
```javascript
const message = "Hello, world!";
function greet(name) {
  console.log(`${message} Welcome, ${name}!`);
}
greet("Developer");
```

### Python
```python
def fibonacci(n):
    if n <= 1:
        return n
    return fibonacci(n-1) + fibonacci(n-2)

print([fibonacci(i) for i in range(10)])
```

---

## 4. Local Images
You can embed local images by specifying absolute or relative paths. The editor resolves them relative to this markdown file:

`![Local Image](images/preview.png)` (If you copy a preview image into a folder named `images` next to this file).

---

## 5. Keyboard Navigation
- **Enter**: Split paragraph into two blocks.
- **Backspace**: Merge active block with the previous block when cursor is at index 0.
- **ArrowUp / ArrowDown**: Navigate between blocks naturally.
- **Ctrl+N**: Create a new file.
- **Ctrl+O**: Open a file.
- **Ctrl+S**: Save the current file.
