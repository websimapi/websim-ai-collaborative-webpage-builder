const room = new WebsimSocket();

const safeJsonParse = (str, defaultValue = null) => {
  if (typeof str !== 'string') return defaultValue;
  try {
    return JSON.parse(str);
  } catch (e) {
    console.error("JSON Parse Error:", e, "String was:", str);
    return defaultValue;
  }
};

const DEFAULT_HTML_JSON = { tag: 'div', attributes: { id: 'ai-content-area-v2' }, children: [{ tag: 'p', children: ['Welcome! Add a comment to ask the AI to build this page.'] }] };
const DEFAULT_CSS_JSON = [{ selector: '#ai-content-area-v2', declarations: { 'padding': '20px', 'border': '1px solid #e0e0e0', 'background-color': '#f9f9f9', 'min-height': '150px', 'border-radius':'5px' } }];
const DEFAULT_JS_JSON = [{ command: 'log', message: 'AI Page Initialized. No custom JS loaded yet.' }];

async function retryOperation(operation, retries = 3, delay = 1000) {
  for (let i = 0; i < retries; i++) {
    try {
      return await operation();
    } catch (error) {
      console.warn(`Operation failed (attempt ${i + 1}/${retries}):`, error);
      if (i === retries - 1) throw error;
      await new Promise(resolve => setTimeout(resolve, delay * (i + 1)));
    }
  }
}

function applyCssJson(cssJson, styleElementId = 'ai-generated-styles-v2') {
  let styleSheet = document.getElementById(styleElementId);
  if (!styleSheet) {
    styleSheet = document.createElement('style');
    styleSheet.id = styleElementId;
    document.head.appendChild(styleSheet);
  }
  
  let cssString = "";
  if (Array.isArray(cssJson)) {
    cssJson.forEach(rule => {
      if (rule && rule.selector && rule.declarations) {
        cssString += `${rule.selector} {\n`;
        for (const prop in rule.declarations) {
          cssString += `  ${prop}: ${rule.declarations[prop]};\n`;
        }
        cssString += `}\n`;
      }
    });
  }
  styleSheet.textContent = cssString;
}

function interpretJsJson(jsJson, targetElementContext) {
  if (Array.isArray(jsJson)) {
    jsJson.forEach(instr => {
      if (!instr || !instr.command) return;
      try {
        switch (instr.command) {
          case 'log':
            console.log(instr.message);
            break;
          case 'alert':
            alert(instr.message);
            break;
          case 'set_text':
            if (instr.selector && typeof instr.text !== 'undefined') {
              const el = document.querySelector(instr.selector);
              if (el) el.textContent = instr.text;
              else console.warn(`JS Interpreter: Element not found for selector ${instr.selector}`);
            }
            break;
          // Add more commands as needed
          default:
            console.warn(`Unknown JS command: ${instr.command}`);
        }
      } catch (e) {
        console.error("Error interpreting JS command:", instr, e);
      }
    });
  }
}

function JsonToHtml({ node }) {
  if (typeof node === 'string') {
    return node;
  }
  if (!node || !node.tag || typeof node.tag !== 'string') {
    return null;
  }

  const { tag, attributes, children } = node;
  const Tag = tag.toLowerCase();

  const processedAttributes = {};
  if (attributes) {
    for (const key in attributes) {
      if (key === 'style' && typeof attributes[key] === 'object') {
        processedAttributes[key] = attributes[key];
      } else if (typeof attributes[key] === 'string' || typeof attributes[key] === 'number' || typeof attributes[key] === 'boolean') {
         processedAttributes[key.replace(/[A-Z]/g, m => "-" + m.toLowerCase())] = attributes[key];
      }
    }
  }
  // Ensure the main content div always has the correct ID for JS interpreter targeting
  if (Tag === 'div' && attributes && attributes.id === 'ai-content-area-v2') {
      processedAttributes.id = 'ai-content-area-v2';
  }


  try {
    return React.createElement(
      Tag,
      processedAttributes,
      Array.isArray(children) ? children.map((child, index) => React.createElement(JsonToHtml, { key: index, node: child })) : (typeof children === 'string' ? children : null)
    );
  } catch (e) {
    console.error("Error rendering HTML tag:", Tag, "with node:", node, "Error:", e);
    return React.createElement('div', {style: {color: 'red', border: '1px solid red', padding: '10px'}}, `Error rendering element '${Tag}'. Check console for details.`);
  }
}

function App() {
  const [htmlJson, setHtmlJson] = React.useState(DEFAULT_HTML_JSON);
  const [cssJson, setCssJson] = React.useState(DEFAULT_CSS_JSON);
  const [jsJson, setJsJson] = React.useState(DEFAULT_JS_JSON);

  const [newComment, setNewComment] = React.useState('');
  const [currentUser, setCurrentUser] = React.useState(null);
  const [processingAi, setProcessingAi] = React.useState(false);
  const [lastError, setLastError] = React.useState('');

  React.useEffect(() => {
    window.websim.getCurrentUser().then(setCurrentUser).catch(err => {
        console.error("Error getting current user:", err);
        setLastError("Could not fetch user data.");
    });
  }, []);
  
  const subscribeAndSet = React.useCallback((componentType, setter, defaultValue) => {
    const collection = room.collection('website_component_v2').filter({ component_type: componentType });
    
    const updateSetter = (items) => {
      const latestItem = items.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
      if (latestItem && latestItem.content) {
        setter(safeJsonParse(latestItem.content, defaultValue));
      } else {
        setter(defaultValue);
      }
    };

    const unsubscribe = collection.subscribe(updateSetter);
    updateSetter(collection.getList()); // Sync initial state

    return unsubscribe;
  }, []); // Empty dependency array as it defines the function, doesn't run it directly

  React.useEffect(() => {
    const unsubHtml = subscribeAndSet('html_structure', setHtmlJson, DEFAULT_HTML_JSON);
    const unsubCss = subscribeAndSet('css_rules', setCssJson, DEFAULT_CSS_JSON);
    const unsubJs = subscribeAndSet('js_logic', setJsJson, DEFAULT_JS_JSON);
    
    return () => {
      unsubHtml();
      unsubCss();
      unsubJs();
    };
  }, [subscribeAndSet]); // Depend on subscribeAndSet

  const commentsUnsorted = React.useSyncExternalStore(
    callback => room.collection('ai_comment_v2').subscribe(callback),
    () => room.collection('ai_comment_v2').getList()
  );
  const comments = React.useMemo(() => 
    [...(commentsUnsorted || [])].sort((a,b) => new Date(b.created_at) - new Date(a.created_at)), 
    [commentsUnsorted]
  );


  const handleCommentSubmit = async (e) => {
    e.preventDefault();
    if (!newComment.trim() || !currentUser) return;
    setLastError('');
    try {
      await retryOperation(() => room.collection('ai_comment_v2').create({
        text: newComment,
        status: 'pending',
      }));
      setNewComment('');
    } catch (error) {
      console.error('Failed to submit comment:', error);
      setLastError('Failed to submit comment. Please try again.');
    }
  };
  
  const processNextComment = React.useCallback(async () => {
    if (processingAi) return;

    const pendingComments = room.collection('ai_comment_v2').filter({ status: 'pending' }).getList()
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

    if (pendingComments.length === 0) return;

    setProcessingAi(true);
    setLastError('');
    const commentToProcess = pendingComments[0];

    try {
      await retryOperation(() => room.collection('ai_comment_v2').update(commentToProcess.id, { status: 'processing' }));
      
      const fetchLatestComponent = async (type, defaultVal) => {
        const items = await retryOperation(() => room.collection('website_component_v2').filter({ component_type: type }).getList());
        const latest = items.sort((a,b) => new Date(b.created_at) - new Date(a.created_at))[0];
        return latest ? safeJsonParse(latest.content, defaultVal) : defaultVal;
      };

      const currentHtmlForAi = await fetchLatestComponent('html_structure', DEFAULT_HTML_JSON);
      const currentCssForAi = await fetchLatestComponent('css_rules', DEFAULT_CSS_JSON);
      const currentJsForAi = await fetchLatestComponent('js_logic', DEFAULT_JS_JSON);

      const systemPrompt = `You are an AI assistant that helps build a webpage. The webpage is defined by three JSON structures: one for HTML, one for CSS, and one for JavaScript (a list of simple commands).
Current HTML JSON: ${JSON.stringify(currentHtmlForAi)}
Current CSS JSON: ${JSON.stringify(currentCssForAi)}
Current JS JSON: ${JSON.stringify(currentJsForAi)}

User request: "${commentToProcess.text}"

Based on the user request, update ONE of the JSON structures (HTML, CSS, or JS).
Output ONLY a JSON object with two keys: 'component_type' (string: 'html_structure', 'css_rules', or 'js_logic') and 'new_content' (the complete new JSON for that component).
For HTML, use a structure like: { "tag": "div", "attributes": { "id": "main" }, "children": [{ "tag": "p", "children": ["text"] }] }. Ensure all attributes are valid HTML attributes and values are strings. Ensure the main content div has "id": "ai-content-area-v2".
For CSS, use an array of rules: [{ "selector": "body", "declarations": { "background-color": "blue", "font-size": "16px" } }]. Property values must be strings.
For JS, use an array of simple commands like: [{ "command": "log", "message": "Hello" }, { "command": "alert", "message": "World" }, { "command": "set_text", "selector": "#elementId", "text": "New text" }].
Do not add any other text or explanation. If you cannot fulfill the request or it's unclear, output: {"error": "Could not process request: [your reason]"}.`;

      const completion = await websim.chat.completions.create({
        messages: [{ role: 'system', content: systemPrompt }], // user content is part of system for this setup
        json: true,
      });

      const aiResponse = safeJsonParse(completion.content);

      if (aiResponse && aiResponse.error) {
        throw new Error(`AI Error: ${aiResponse.error}`);
      }

      if (aiResponse && aiResponse.component_type && typeof aiResponse.new_content !== 'undefined') {
        const newComponentRecord = await retryOperation(() => room.collection('website_component_v2').create({
          component_type: aiResponse.component_type,
          content: JSON.stringify(aiResponse.new_content),
          source_comment_id: commentToProcess.id,
        }));
        await retryOperation(() => room.collection('ai_comment_v2').update(commentToProcess.id, {
          status: `processed_${aiResponse.component_type.replace('_', '')}`, // e.g. processed_htmlstructure
          processed_content_id: newComponentRecord.id,
        }));
      } else {
        console.error("Invalid AI response:", aiResponse);
        throw new Error('Invalid AI response format. Missing component_type or new_content.');
      }

    } catch (error) {
      console.error('AI Processing Error:', error);
      setLastError(`AI Error: ${error.message}`);
      try {
        await retryOperation(() => room.collection('ai_comment_v2').update(commentToProcess.id, {
          status: 'failed',
          error_message: error.message.substring(0, 500), // Limit error message length
        }));
      } catch (dbError) {
        console.error('Failed to update comment status to failed:', dbError);
        setLastError(`AI Error: ${error.message}. Also failed to update comment status.`);
      }
    } finally {
      setProcessingAi(false);
    }
  }, [processingAi]); // Add all dependencies processNextComment uses from App's scope.
  
  React.useEffect(() => {
    const intervalId = setInterval(() => {
      processNextComment();
    }, 7000); 
    processNextComment(); // Initial check on load
    return () => clearInterval(intervalId);
  }, [processNextComment]);


  React.useEffect(() => {
    applyCssJson(cssJson);
  }, [cssJson]);

  React.useEffect(() => {
    const contentArea = document.getElementById('ai-content-area-v2');
    interpretJsJson(jsJson, contentArea || document.body);
  }, [jsJson, htmlJson]); // Re-run JS if HTML (potential selectors) or JS code changes.


  return (
    React.createElement('div', { className: 'container' },
      React.createElement('h1', null, 'AI Collaborative Webpage Builder'),
      React.createElement('p', { style: { textAlign: 'center', marginBottom: '20px'} }, 'The AI listens to comments and updates the page below. It attempts to make one change (HTML, CSS, or JS) at a time.'),
      
      React.createElement('div', { className: 'app-columns' },
        React.createElement('div', { className: 'column comments-column' },
          React.createElement('h2', null, 'Comments & Instructions'),
          React.createElement('form', { onSubmit: handleCommentSubmit },
            React.createElement('textarea', {
              value: newComment,
              onChange: e => setNewComment(e.target.value),
              placeholder: currentUser ? 'Enter your instruction for the AI...' : 'Loading user information...',
              rows: 4,
              disabled: !currentUser || processingAi
            }),
            React.createElement('button', { type: 'submit', disabled: !currentUser || !newComment.trim() || processingAi },
              processingAi ? 'AI is Thinking...' : 'Submit to AI'
            )
          ),
          lastError && React.createElement('p', { style: { color: 'red', fontWeight: 'bold' } }, lastError),
          React.createElement('div', { className: 'comment-list' },
            comments.map(comment => (
              React.createElement('div', { key: comment.id, className: 'comment-item' },
                React.createElement('img', { 
                    src: `https://images.websim.com/avatar/${comment.username}`, 
                    alt: comment.username, 
                    className: 'avatar',
                    onError: (e) => { e.target.style.display = 'none'; } // Hide if avatar fails
                }),
                React.createElement('div', {className: 'comment-content'},
                    React.createElement('strong', null, `@${comment.username}`),
                    React.createElement('p', null, comment.text),
                    React.createElement('small', null, `Status: ${comment.status} | ${new Date(comment.created_at).toLocaleString()}`),
                    comment.status === 'failed' && comment.error_message && React.createElement('p', {style: {color: '#e74c3c', fontSize: '0.9em', marginTop: '5px'}}, `Error: ${comment.error_message}`)
                )
              )
            ))
          )
        ),
        React.createElement('div', { className: 'column rendered-website-column' },
          React.createElement('h2', null, 'Live AI-Generated Website'),
          React.createElement('div', { id: 'website_content_display_area_v2', className: 'render-area' },
            htmlJson ? React.createElement(JsonToHtml, { node: htmlJson }) : React.createElement('p', null, 'Loading HTML structure...')
          )
        )
      )
    )
  );
}

ReactDOM.render(React.createElement(App), document.getElementById('root'));

