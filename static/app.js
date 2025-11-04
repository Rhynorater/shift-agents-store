// API Configuration
const API_BASE = '/api';

// State management
let currentView = 'store';
let prompts = [];
let stats = { tags: {}, authors: [] };
let adminToken = localStorage.getItem('admin_token') || '';
let selectedTag = null;
let selectedAuthor = null;
let searchQuery = '';

// Initialize app
document.addEventListener('DOMContentLoaded', () => {
    const params = new URLSearchParams(window.location.search);
    const view = params.get('view');
    const gistRef = params.get('gist_ref');
    
    if (view === 'prompt' && gistRef) {
        showPromptDetail(gistRef);
    } else if (view) {
        navigate(view);
    } else {
        navigate('store');
    }
});

// Navigation
function navigate(view) {
    currentView = view;
    const url = new URL(window.location);
    url.searchParams.set('view', view);
    window.history.pushState({}, '', url);
    
    switch(view) {
        case 'store':
            showStore();
            break;
        case 'submit':
            showSubmitForm();
            break;
        case 'admin':
            showAdmin();
            break;
        default:
            showStore();
    }
}

// Store View
async function showStore() {
    const content = document.getElementById('content');
    content.innerHTML = '<div class="spinner"></div>';
    
    try {
        const [promptsRes, statsRes] = await Promise.all([
            fetch(`${API_BASE}/prompts`),
            fetch(`${API_BASE}/stats`)
        ]);
        
        prompts = await promptsRes.json();
        stats = await statsRes.json();
        
        renderStore();
    } catch (error) {
        content.innerHTML = `<div class="text-red-500">Error loading prompts: ${error.message}</div>`;
    }
}

function renderStore() {
    const content = document.getElementById('content');
    
    // Filter prompts
    let filteredPrompts = prompts;
    
    if (searchQuery) {
        const query = searchQuery.toLowerCase();
        filteredPrompts = filteredPrompts.filter(p => 
            (p.gist_description && p.gist_description.toLowerCase().includes(query)) ||
            (p.file_name && p.file_name.toLowerCase().includes(query))
        );
    }
    
    if (selectedTag) {
        filteredPrompts = filteredPrompts.filter(p => 
            p.tags && p.tags.includes(selectedTag)
        );
    }
    
    if (selectedAuthor) {
        filteredPrompts = filteredPrompts.filter(p => 
            p.author_name === selectedAuthor
        );
    }
    
    // Sort by stars (already sorted by backend, but maintain)
    filteredPrompts.sort((a, b) => (b.gist_stars || 0) - (a.gist_stars || 0));
    
    content.innerHTML = `
        <div class="mb-6">
            <h2 class="text-3xl font-bold mb-6">Prompt Store</h2>
            
            <!-- Search -->
            <div class="mb-6">
                <input 
                    type="text" 
                    id="searchInput" 
                    placeholder="Search by description or filename..." 
                    class="w-full px-4 py-2 rounded-lg bg-surface-800 border border-surface-700"
                    value="${searchQuery}"
                    oninput="handleSearch(this.value)"
                >
            </div>
            
            <!-- Filters -->
            <div class="flex gap-6 mb-6">
                <!-- Tags -->
                <div class="flex-1">
                    <h3 class="text-sm font-semibold text-surface-400 mb-2">Tags</h3>
                    <div class="flex flex-wrap gap-2">
                        ${selectedTag ? `
                            <button onclick="clearTagFilter()" class="tag bg-primary-600 text-surface-0">
                                ${selectedTag} (${stats.tags[selectedTag] || 0}) ×
                            </button>
                        ` : ''}
                        ${Object.entries(stats.tags)
                            .sort((a, b) => b[1] - a[1])
                            .filter(([tag]) => !selectedTag || tag !== selectedTag)
                            .slice(0, 20)
                            .map(([tag, count]) => `
                                <button onclick="filterByTag('${tag}')" class="tag bg-surface-700 hover:bg-surface-600 text-surface-200">
                                    ${tag} (${count})
                                </button>
                            `).join('')}
                    </div>
                </div>
                
                <!-- Authors -->
                <div class="flex-1">
                    <h3 class="text-sm font-semibold text-surface-400 mb-2">Authors</h3>
                    <select 
                        id="authorFilter" 
                        class="w-full px-4 py-2 rounded-lg bg-surface-800 border border-surface-700"
                        onchange="filterByAuthor(this.value)"
                    >
                        <option value="">All Authors</option>
                        ${stats.authors.map(author => `
                            <option value="${author}" ${selectedAuthor === author ? 'selected' : ''}>${author}</option>
                        `).join('')}
                    </select>
                </div>
            </div>
            
            <!-- Prompts List -->
            <div class="space-y-4">
                ${filteredPrompts.length === 0 ? `
                    <div class="text-center py-12 text-surface-400">
                        No prompts found matching your filters.
                    </div>
                ` : filteredPrompts.map(prompt => renderPromptCard(prompt)).join('')}
            </div>
        </div>
    `;
}

function renderPromptCard(prompt) {
    const tags = prompt.tags || [];
    return `
        <div 
            class="prompt-card bg-surface-800 rounded-lg p-6 border border-surface-700 cursor-pointer hover:border-primary-500 transition-colors" 
            data-gist-ref="${escapeHtml(prompt.gist_url)}"
            onclick="viewPrompt('${prompt.gist_url}')"
        >
            <div class="flex justify-between items-start mb-4">
                <div class="flex-1">
                    <h3 class="text-xl font-semibold text-surface-0 mb-2">${escapeHtml(prompt.gist_description || 'Untitled')}</h3>
                    <div class="text-sm text-surface-400 mb-2">
                        <span class="mr-4">File: ${escapeHtml(prompt.file_name || 'N/A')}</span>
                        <span class="mr-4">Author: ${escapeHtml(prompt.author_name)}</span>
                        <span class="mr-4">GitHub: <a href="https://github.com/${escapeHtml(prompt.author_github)}" target="_blank" class="text-primary-400 hover:text-primary-300" onclick="event.stopPropagation()">${escapeHtml(prompt.author_github)}</a></span>
                        <span class="mr-4">⭐ ${prompt.gist_stars || 0}</span>
                        ${prompt.last_checked ? `<span class="mr-4">Updated: ${formatDate(prompt.last_checked)}</span>` : ''}
                    </div>
                </div>
                <div class="ml-4 flex gap-2">
                    <button 
                        onclick="viewPrompt('${prompt.gist_url}'); event.stopPropagation();" 
                        class="px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 transition-colors font-medium"
                    >
                        View
                    </button>
                    <a 
                        href="https://gist.github.com/${escapeHtml(prompt.gist_url)}" 
                        target="_blank" 
                        class="px-4 py-2 rounded-lg bg-surface-700 hover:bg-surface-600 transition-colors flex items-center gap-2"
                        onclick="event.stopPropagation()"
                    >
                        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" class="text-surface-200 flex-shrink-0">
                            <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.012 8.012 0 0 0 16 8c0-4.42-3.58-8-8-8z"/>
                        </svg>
                        <span class="text-sm text-surface-200">View on GitHub</span>
                    </a>
                </div>
            </div>
            
            ${tags.length > 0 ? `
                <div class="flex flex-wrap gap-2 mb-4">
                    ${tags.map(tag => `
                        <span class="tag bg-surface-700 text-surface-200">${escapeHtml(tag)}</span>
                    `).join('')}
                </div>
            ` : ''}
        </div>
    `;
}

function handleSearch(query) {
    searchQuery = query;
    renderStore();
}

function filterByTag(tag) {
    selectedTag = tag;
    renderStore();
}

function clearTagFilter() {
    selectedTag = null;
    renderStore();
}

function filterByAuthor(author) {
    selectedAuthor = author || null;
    renderStore();
}

function viewPrompt(gistRef) {
    const url = new URL(window.location);
    url.searchParams.set('view', 'prompt');
    url.searchParams.set('gist_ref', gistRef);
    window.location.href = url.toString();
}

async function showPromptDetail(gistRef) {
    const content = document.getElementById('content');
    content.innerHTML = '<div class="spinner"></div>';
    
    try {
        // Fetch from API first
        const response = await fetch(`${API_BASE}/prompt/${gistRef}`);
        if (!response.ok) {
            throw new Error('Prompt not found');
        }
        
        const prompt = await response.json();
        
        // Fetch real-time from GitHub Gist JSON endpoint
        const gistJsonUrl = `https://gist.github.com/${gistRef}.json`;
        
        let realTimeContent = prompt.prompt_body;
        let realTimeDescription = prompt.gist_description;
        let realTimeFileName = prompt.file_name;
        
        try {
            const gistResponse = await fetch(gistJsonUrl);
            if (gistResponse.ok) {
                const gistData = await gistResponse.json();
                realTimeDescription = gistData.description || prompt.gist_description;
                
                // Extract markdown content from the JSON response
                if (gistData.files && Array.isArray(gistData.files) && gistData.files.length > 0) {
                    // Find first .md file
                    const mdFile = gistData.files.find(f => f.endsWith('.md'));
                    if (mdFile) {
                        realTimeFileName = mdFile;
                        
                        // Extract raw URL from the div HTML if available
                        let rawUrl = null;
                        if (gistData.div) {
                            const rawMatch = gistData.div.match(/href="(https:\/\/gist\.github\.com\/[^/]+\/[^/]+\/raw\/[^"]+)"/);
                            if (rawMatch && rawMatch[1]) {
                                rawUrl = rawMatch[1];
                            }
                        }
                        
                        // Fallback: construct raw URL if not found in div
                        if (!rawUrl) {
                            const [username, gistId] = gistRef.split('/');
                            rawUrl = `https://gist.githubusercontent.com/${username}/${gistId}/raw/${mdFile}`;
                        }
                        
                        // Fetch the raw file content for the raw view
                        try {
                            const rawResponse = await fetch(rawUrl);
                            if (rawResponse.ok) {
                                realTimeContent = await rawResponse.text();
                            }
                        } catch (rawErr) {
                            console.warn('Failed to fetch raw file content, using cached version');
                        }
                    }
                }
            }
        } catch (e) {
            console.warn('Failed to fetch real-time Gist data, using cached version');
        }
        
        content.innerHTML = `
            <div class="mb-6">
                <button onclick="navigate('store')" class="mb-4 px-4 py-2 rounded-lg bg-surface-700 hover:bg-surface-600 transition-colors">
                    ← Back to Store
                </button>
                
                <div class="bg-surface-800 rounded-lg p-6 border border-surface-700">
                    <div class="mb-6">
                        <h2 class="text-3xl font-bold mb-4">${escapeHtml(realTimeDescription || 'Untitled')}</h2>
                        <div class="text-sm text-surface-400 mb-4">
                            <span class="mr-4">File: ${escapeHtml(realTimeFileName || 'N/A')}</span>
                            <span class="mr-4">Author: ${escapeHtml(prompt.author_name)}</span>
                            <span class="mr-4">GitHub: <a href="https://github.com/${escapeHtml(prompt.author_github)}" target="_blank" class="text-primary-400 hover:text-primary-300">${escapeHtml(prompt.author_github)}</a></span>
                            <span class="mr-4">Gist: <a href="https://gist.github.com/${escapeHtml(gistRef)}" target="_blank" class="text-primary-400 hover:text-primary-300">View on GitHub</a></span>
                            <span class="mr-4">⭐ ${prompt.gist_stars || 0}</span>
                            ${prompt.last_checked ? `<span class="mr-4">Updated: ${formatDate(prompt.last_checked)}</span>` : ''}
                        </div>
                        
                        ${(prompt.tags || []).length > 0 ? `
                            <div class="flex flex-wrap gap-2 mb-4">
                                ${prompt.tags.map(tag => `
                                    <span class="tag bg-surface-700 text-surface-200">${escapeHtml(tag)}</span>
                                `).join('')}
                            </div>
                        ` : ''}
                    </div>
                    
                    <div class="mb-4 flex gap-4">
                        <button 
                            class="copy-prompt-content-btn px-4 py-2 rounded-lg bg-secondary-600 hover:bg-secondary-700 transition-colors"
                        >
                            📋 Copy Prompt
                        </button>
                    </div>
                    
                    <!-- Tabs for raw/rendered view -->
                    <div class="mb-4 border-b border-surface-700">
                        <button 
                            class="tab-btn px-4 py-2 border-b-2 border-primary-500 text-primary-400 font-semibold transition-colors"
                            data-tab="rendered"
                        >
                            Rendered
                        </button>
                        <button 
                            class="tab-btn px-4 py-2 border-b-2 border-transparent text-surface-400 hover:text-surface-200 transition-colors"
                            data-tab="raw"
                        >
                            Raw
                        </button>
                    </div>
                    
                    <!-- Rendered markdown view -->
                    <div id="rendered-view" class="bg-surface-900 rounded-lg border border-surface-700 overflow-hidden">
                        <iframe id="gist-iframe" style="width: 100%; min-height: 500px; border: none; background: #111827; display: block;"></iframe>
                    </div>
                    
                    <!-- Raw markdown view -->
                    <div id="raw-view" class="bg-surface-900 rounded-lg p-6 border border-surface-700 hidden">
                        <pre class="prompt-content whitespace-pre-wrap text-sm text-surface-200 font-mono">${escapeHtml(realTimeContent)}</pre>
                    </div>
                </div>
            </div>
        `;
        
        // Load GitHub gist embed in iframe using srcdoc
        const gistIframe = content.querySelector('#gist-iframe');
        if (gistIframe) {
            // Create iframe content with the gist embed script
            const iframeContent = `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <style>
        * {
            box-sizing: border-box;
        }
        body {
            margin: 0;
            padding: 2rem;
            background: #111827;
            color: #f3f4f6;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', 'Oxygen', 'Ubuntu', 'Cantarell', 'Fira Sans', 'Droid Sans', 'Helvetica Neue', sans-serif;
            line-height: 1.6;
        }
        .gist {
            color: #f3f4f6 !important;
            max-width: 100%;
        }
        .gist .gist-file {
            border: none !important;
            margin-bottom: 0 !important;
        }
        .gist .gist-data {
            background: transparent !important;
            border: none !important;
        }
        .markdown-body {
            color: #f3f4f6 !important;
            background: transparent !important;
            padding: 0 !important;
        }
        .markdown-body h1,
        .markdown-body h2,
        .markdown-body h3,
        .markdown-body h4,
        .markdown-body h5,
        .markdown-body h6 {
            color: #f3f4f6 !important;
            margin-top: 1.5em !important;
            margin-bottom: 0.5em !important;
            font-weight: 600 !important;
        }
        .markdown-body p {
            color: #e5e7eb !important;
            margin-bottom: 1em !important;
        }
        .markdown-body a {
            color: #f87171 !important;
            text-decoration: underline !important;
        }
        .markdown-body a:hover {
            color: #ef4444 !important;
        }
        .markdown-body code {
            background-color: #374151 !important;
            color: #f3f4f6 !important;
            padding: 0.125rem 0.375rem !important;
            border-radius: 0.25rem !important;
            font-size: 0.875em !important;
        }
        .markdown-body pre {
            background-color: #1f2937 !important;
            color: #f3f4f6 !important;
            padding: 1rem !important;
            border-radius: 0.5rem !important;
            overflow-x: auto !important;
            margin: 1em 0 !important;
            border: 1px solid #374151 !important;
        }
        .markdown-body pre code {
            background-color: transparent !important;
            color: #f3f4f6 !important;
            padding: 0 !important;
        }
        .markdown-body ul,
        .markdown-body ol {
            color: #e5e7eb !important;
            margin: 1em 0 !important;
            padding-left: 2em !important;
        }
        .markdown-body li {
            color: #e5e7eb !important;
            margin: 0.5em 0 !important;
        }
        .markdown-body blockquote {
            border-left: 4px solid #ef4444 !important;
            padding-left: 1em !important;
            margin: 1em 0 !important;
            color: #9ca3af !important;
        }
        .gist-meta {
            display: none !important;
        }
    </style>
</head>
<body>
    <script src="https://gist.github.com/${gistRef}.js"></script>
</body>
</html>`;
            
            // Set iframe content using srcdoc
            gistIframe.srcdoc = iframeContent;
            
            // Adjust iframe height after content loads
            let resizeAttempts = 0;
            const maxResizeAttempts = 5;
            
            const resizeIframe = () => {
                try {
                    const iframeDoc = gistIframe.contentDocument || gistIframe.contentWindow.document;
                    if (iframeDoc) {
                        const gistElement = iframeDoc.querySelector('.gist');
                        const body = iframeDoc.body;
                        if (gistElement || body) {
                            const height = Math.max(
                                gistElement ? gistElement.scrollHeight : 0,
                                body ? body.scrollHeight : 0,
                                500
                            );
                            if (height > 100) {
                                gistIframe.style.height = (height + 40) + 'px';
                            } else if (resizeAttempts < maxResizeAttempts) {
                                // Content might still be loading, try again
                                resizeAttempts++;
                                setTimeout(resizeIframe, 300);
                            }
                        }
                    }
                } catch (e) {
                    // Cross-origin restrictions may prevent height adjustment
                    if (resizeAttempts === 0) {
                        console.warn('Could not adjust iframe height:', e);
                    }
                }
            };
            
            gistIframe.onload = function() {
                // Try to resize immediately
                setTimeout(resizeIframe, 100);
                // Also try again after a delay to catch async content
                setTimeout(resizeIframe, 1000);
            };
        }
        
        // Attach event listeners for tabs
        const tabButtons = content.querySelectorAll('.tab-btn');
        tabButtons.forEach(btn => {
            btn.addEventListener('click', function() {
                const tab = this.getAttribute('data-tab');
                
                // Update button styles
                tabButtons.forEach(b => {
                    if (b === this) {
                        b.classList.remove('text-surface-400', 'border-transparent');
                        b.classList.add('text-primary-400', 'border-primary-500', 'font-semibold');
                    } else {
                        b.classList.remove('text-primary-400', 'border-primary-500', 'font-semibold');
                        b.classList.add('text-surface-400', 'border-transparent');
                    }
                });
                
                // Show/hide views
                if (tab === 'raw') {
                    content.querySelector('#raw-view').classList.remove('hidden');
                    content.querySelector('#rendered-view').classList.add('hidden');
                } else {
                    content.querySelector('#raw-view').classList.add('hidden');
                    content.querySelector('#rendered-view').classList.remove('hidden');
                }
            });
        });
        
        // Attach event listener for copy button - use the raw markdown content
        const copyBtn = content.querySelector('.copy-prompt-content-btn');
        if (copyBtn) {
            copyBtn.addEventListener('click', () => {
                // Always copy from the raw markdown content we fetched
                copyPromptContent(realTimeContent);
            });
        }
    } catch (error) {
        content.innerHTML = `<div class="text-red-500">Error loading prompt: ${error.message}</div>`;
    }
}

async function copyPrompt(gistRef) {
    try {
        const response = await fetch(`${API_BASE}/prompt/${gistRef}`);
        if (!response.ok) {
            throw new Error('Failed to fetch prompt');
        }
        const prompt = await response.json();
        
        // Try to copy to clipboard
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(prompt.prompt_body);
        } else {
            // Fallback for older browsers
            const textArea = document.createElement('textarea');
            textArea.value = prompt.prompt_body;
            textArea.style.position = 'fixed';
            textArea.style.left = '-999999px';
            document.body.appendChild(textArea);
            textArea.select();
            try {
                document.execCommand('copy');
            } catch (err) {
                // Silent failure - user can manually copy if needed
            }
            document.body.removeChild(textArea);
        }
    } catch (error) {
        alert('Failed to copy prompt: ' + error.message);
    }
}

function copyPromptContent(content) {
    // Content is already provided from the DOM
    try {
        // Try to copy to clipboard
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(content).catch(err => {
                // Fallback if clipboard API fails
                fallbackCopy(content);
            });
        } else {
            // Fallback for older browsers
            fallbackCopy(content);
        }
    } catch (error) {
        fallbackCopy(content);
    }
}

function fallbackCopy(content) {
    // Fallback method for older browsers
    const textArea = document.createElement('textarea');
    textArea.value = content;
    textArea.style.position = 'fixed';
    textArea.style.left = '-999999px';
    document.body.appendChild(textArea);
    textArea.select();
    try {
        document.execCommand('copy');
    } catch (err) {
        // Silent failure - user can manually copy if needed
    }
    document.body.removeChild(textArea);
}

// Submit Form View
function showSubmitForm() {
    const content = document.getElementById('content');
    content.innerHTML = `
        <div class="max-w-2xl mx-auto">
            <h2 class="text-3xl font-bold mb-6">Submit a Prompt</h2>
            
            <form id="submitForm" class="bg-surface-800 rounded-lg p-6 border border-surface-700 space-y-6">
                <div>
                    <label class="block text-sm font-semibold mb-2">Author Name *</label>
                    <input 
                        type="text" 
                        id="authorName" 
                        required 
                        pattern="[a-zA-Z\\s\\.\\-']{2,100}"
                        class="w-full px-4 py-2 rounded-lg bg-surface-700 border border-surface-600"
                        placeholder="John Doe"
                    >
                    <p class="text-xs text-surface-400 mt-1">2-100 characters, letters, spaces, dots, hyphens, apostrophes only</p>
                </div>
                
                <div>
                    <label class="block text-sm font-semibold mb-2">GitHub Gist URL *</label>
                    <input 
                        type="url" 
                        id="gistUrl" 
                        required 
                        class="w-full px-4 py-2 rounded-lg bg-surface-700 border border-surface-600"
                        placeholder="https://gist.github.com/username/abc123..."
                    >
                    <p class="text-xs text-surface-400 mt-1">Must be a public GitHub Gist containing at least one .md file</p>
                </div>
                
                <div>
                    <label class="block text-sm font-semibold mb-2">Tags (Optional)</label>
                    <input 
                        type="text" 
                        id="tags" 
                        class="w-full px-4 py-2 rounded-lg bg-surface-700 border border-surface-600"
                        placeholder="security, automation, testing"
                    >
                    <p class="text-xs text-surface-400 mt-1">Comma-separated, max 5 tags. Each tag: 1-64 characters, letters, hyphens, underscores only</p>
                </div>
                
                <div>
                    <label class="block text-sm font-semibold mb-2">X (Twitter) Handle (Optional)</label>
                    <input 
                        type="text" 
                        id="authorX" 
                        pattern="@?[a-zA-Z0-9_]{1,15}"
                        class="w-full px-4 py-2 rounded-lg bg-surface-700 border border-surface-600"
                        placeholder="@username or username"
                    >
                </div>
                
                <div>
                    <label class="block text-sm font-semibold mb-2">LinkedIn URL (Optional)</label>
                    <input 
                        type="url" 
                        id="authorLinkedIn" 
                        pattern="https?://(www\\.)?linkedin\\.com/.*"
                        class="w-full px-4 py-2 rounded-lg bg-surface-700 border border-surface-600"
                        placeholder="https://linkedin.com/in/username"
                    >
                </div>
                
                <div>
                    <label class="block text-sm font-semibold mb-2">Discord Handle (Optional)</label>
                    <input 
                        type="text" 
                        id="authorDiscord" 
                        pattern="[a-z0-9\\._\\-]{2,32}"
                        class="w-full px-4 py-2 rounded-lg bg-surface-700 border border-surface-600"
                        placeholder="username"
                    >
                    <p class="text-xs text-surface-400 mt-1">2-32 lowercase characters, dots, underscores, hyphens only</p>
                </div>
                
                <div>
                    <label class="block text-sm font-semibold mb-2">Email (Optional)</label>
                    <input 
                        type="email" 
                        id="authorEmail" 
                        class="w-full px-4 py-2 rounded-lg bg-surface-700 border border-surface-600"
                        placeholder="email@example.com"
                    >
                </div>
                
                <div id="recaptchaContainer"></div>
                
                <button 
                    type="submit" 
                    class="w-full px-6 py-3 rounded-lg bg-primary-600 hover:bg-primary-700 transition-colors font-semibold"
                >
                    Submit Prompt
                </button>
                
                <div id="submitMessage" class="hidden"></div>
            </form>
        </div>
    `;
    
    // Load reCAPTCHA if needed
    loadRecaptcha();
    
    // Handle form submission
    document.getElementById('submitForm').addEventListener('submit', handleSubmit);
}

async function loadRecaptcha() {
    // Check if captcha is enabled
    try {
        const response = await fetch(`${API_BASE}/config`);
        if (response.ok) {
            const config = await response.json();
            if (config.captcha_enabled && config.recaptcha_site_key) {
                // Load reCAPTCHA script if not already loaded
                if (typeof grecaptcha === 'undefined') {
                    const script = document.createElement('script');
                    script.src = 'https://www.google.com/recaptcha/api.js';
                    script.async = true;
                    script.defer = true;
                    document.head.appendChild(script);
                    
                    // Wait for script to load before creating widget
                    script.onload = () => {
                        const container = document.getElementById('recaptchaContainer');
                        if (container) {
                            container.innerHTML = `<div class="g-recaptcha" data-sitekey="${escapeHtml(config.recaptcha_site_key)}"></div>`;
                        }
                    };
                } else {
                    // Script already loaded, just create widget
                    const container = document.getElementById('recaptchaContainer');
                    if (container) {
                        container.innerHTML = `<div class="g-recaptcha" data-sitekey="${escapeHtml(config.recaptcha_site_key)}"></div>`;
                    }
                }
            }
        }
    } catch (e) {
        // If error, ignore
        console.warn('Failed to load reCAPTCHA config:', e);
    }
}

async function handleSubmit(e) {
    e.preventDefault();
    
    const formData = {
        author_name: document.getElementById('authorName').value.trim(),
        gist_url: document.getElementById('gistUrl').value.trim(),
        tags: document.getElementById('tags').value.trim(),
        author_x: document.getElementById('authorX').value.trim(),
        author_linkedin: document.getElementById('authorLinkedIn').value.trim(),
        author_discord: document.getElementById('authorDiscord').value.trim(),
        author_email: document.getElementById('authorEmail').value.trim()
    };
    
    // Get reCAPTCHA token if enabled and widget exists
    try {
        const recaptchaContainer = document.getElementById('recaptchaContainer');
        if (recaptchaContainer && recaptchaContainer.querySelector('.g-recaptcha')) {
            // Check if grecaptcha is available and has a response
            if (typeof grecaptcha !== 'undefined' && grecaptcha.getResponse) {
                const recaptchaResponse = grecaptcha.getResponse();
                if (recaptchaResponse) {
                    formData.recaptcha_token = recaptchaResponse;
                }
            }
        }
    } catch (e) {
        // reCAPTCHA not available or not enabled, skip
        console.debug('reCAPTCHA not available:', e);
    }
    
    // Validate tags
    if (formData.tags) {
        const tags = formData.tags.split(',').map(t => t.trim()).filter(t => t);
        if (tags.length > 5) {
            showMessage('Maximum 5 tags allowed', 'error');
            return;
        }
        for (const tag of tags) {
            if (!/^[a-zA-Z\-_]{1,64}$/.test(tag)) {
                showMessage(`Invalid tag format: ${tag}`, 'error');
                return;
            }
        }
    }
    
    try {
        const response = await fetch(`${API_BASE}/submit`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(formData)
        });
        
        const result = await response.json();
        
        if (response.ok) {
            showMessage(result.message || 'Prompt submitted successfully!', 'success');
            document.getElementById('submitForm').reset();
            // Reset reCAPTCHA if it exists
            try {
                if (typeof grecaptcha !== 'undefined' && grecaptcha.reset) {
                    grecaptcha.reset();
                }
            } catch (e) {
                // reCAPTCHA not available, ignore
            }
        } else {
            showMessage(result.error || 'Submission failed', 'error');
        }
    } catch (error) {
        showMessage('Error submitting prompt: ' + error.message, 'error');
    }
}

function showMessage(message, type) {
    const messageDiv = document.getElementById('submitMessage');
    messageDiv.className = type === 'error' ? 'text-red-500' : 'text-green-500';
    messageDiv.textContent = message;
    messageDiv.classList.remove('hidden');
    
    setTimeout(() => {
        messageDiv.classList.add('hidden');
    }, 5000);
}

// Admin View
async function showAdmin() {
    const content = document.getElementById('content');
    
    if (!adminToken) {
        content.innerHTML = `
            <div class="max-w-md mx-auto">
                <h2 class="text-3xl font-bold mb-6">Admin Login</h2>
                <div class="bg-surface-800 rounded-lg p-6 border border-surface-700">
                    <input 
                        type="password" 
                        id="adminTokenInput" 
                        placeholder="Enter Admin Token" 
                        class="w-full px-4 py-2 rounded-lg bg-surface-700 border border-surface-600 mb-4"
                    >
                    <button 
                        onclick="adminLogin()" 
                        class="w-full px-6 py-3 rounded-lg bg-primary-600 hover:bg-primary-700 transition-colors font-semibold"
                    >
                        Login
                    </button>
                </div>
            </div>
        `;
        return;
    }
    
    try {
        const [settingsRes, pendingRes] = await Promise.all([
            fetch(`${API_BASE}/admin/settings`, {
                headers: { 'Authorization': `Bearer ${adminToken}` }
            }),
            fetch(`${API_BASE}/admin/pending`, {
                headers: { 'Authorization': `Bearer ${adminToken}` }
            })
        ]);
        
        if (settingsRes.status === 401) {
            adminToken = '';
            localStorage.removeItem('admin_token');
            showAdmin();
            return;
        }
        
        const settings = await settingsRes.json();
        const pending = await pendingRes.json();
        
        renderAdmin(settings, pending);
    } catch (error) {
        content.innerHTML = `<div class="text-red-500">Error loading admin panel: ${error.message}</div>`;
    }
}

function adminLogin() {
    const token = document.getElementById('adminTokenInput').value.trim();
    if (!token) {
        alert('Please enter an admin token');
        return;
    }
    
    adminToken = token;
    localStorage.setItem('admin_token', token);
    showAdmin();
}

async function renderAdmin(settings, pending) {
    const content = document.getElementById('content');
    
    content.innerHTML = `
        <div class="mb-6">
            <div class="flex justify-between items-center mb-6">
                <h2 class="text-3xl font-bold">Admin Panel</h2>
                <button 
                    onclick="adminLogout()" 
                    class="px-4 py-2 rounded-lg bg-surface-700 hover:bg-surface-600 transition-colors"
                >
                    Logout
                </button>
            </div>
            
            <!-- Settings -->
            <div class="bg-surface-800 rounded-lg p-6 border border-surface-700 mb-6">
                <h3 class="text-xl font-semibold mb-4">Settings</h3>
                
                <div class="space-y-4">
                    <div class="flex items-center justify-between">
                        <label class="text-sm font-semibold">Captcha Enabled</label>
                        <input 
                            type="checkbox" 
                            id="captchaEnabled" 
                            ${settings.captcha_enabled === 'true' ? 'checked' : ''}
                            onchange="updateSetting('captcha_enabled', this.checked)"
                            class="w-6 h-6 rounded bg-surface-700 border border-surface-600"
                        >
                    </div>
                    
                    <div class="flex items-center justify-between">
                        <label class="text-sm font-semibold">Approval Required Mode</label>
                        <input 
                            type="checkbox" 
                            id="approvalRequired" 
                            ${settings.approval_required === 'true' ? 'checked' : ''}
                            onchange="updateSetting('approval_required', this.checked)"
                            class="w-6 h-6 rounded bg-surface-700 border border-surface-600"
                        >
                    </div>
                </div>
            </div>
            
            <!-- Pending Submissions -->
            <div class="bg-surface-800 rounded-lg p-6 border border-surface-700">
                <h3 class="text-xl font-semibold mb-4">Pending Submissions (${pending.length})</h3>
                
                ${pending.length === 0 ? `
                    <div class="text-center py-8 text-surface-400">
                        No pending submissions.
                    </div>
                ` : `
                    <div class="space-y-4">
                        ${pending.map(p => renderPendingSubmission(p)).join('')}
                    </div>
                `}
            </div>
        </div>
    `;
}

function renderPendingSubmission(prompt) {
    return `
        <div class="bg-surface-900 rounded-lg p-6 border border-surface-700">
            <div class="mb-4">
                <h4 class="text-lg font-semibold mb-2">${escapeHtml(prompt.gist_description || 'Untitled')}</h4>
                <div class="text-sm text-surface-400 space-y-1">
                    <div>Author: ${escapeHtml(prompt.author_name)}</div>
                    <div>GitHub: <a href="https://github.com/${escapeHtml(prompt.author_github)}" target="_blank" class="text-primary-400">${escapeHtml(prompt.author_github)}</a></div>
                    <div>Gist: <a href="https://gist.github.com/${escapeHtml(prompt.gist_url)}" target="_blank" class="text-primary-400">${escapeHtml(prompt.gist_url)}</a></div>
                    <div>File: ${escapeHtml(prompt.file_name || 'N/A')}</div>
                    <div>Stars: ⭐ ${prompt.gist_stars || 0}</div>
                    ${prompt.tags && prompt.tags.length > 0 ? `
                        <div>Tags: ${prompt.tags.map(t => `<span class="tag bg-surface-700 text-surface-200">${escapeHtml(t)}</span>`).join(' ')}</div>
                    ` : ''}
                </div>
            </div>
            
            <div class="mb-4 bg-surface-800 rounded p-4 max-h-64 overflow-y-auto">
                <pre class="text-xs text-surface-300 whitespace-pre-wrap">${escapeHtml(prompt.prompt_body.substring(0, 500))}${prompt.prompt_body.length > 500 ? '...' : ''}</pre>
            </div>
            
            <div class="flex gap-4">
                <button 
                    onclick="approvePrompt(${prompt.id})" 
                    class="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-700 transition-colors"
                >
                    Approve
                </button>
                <button 
                    onclick="rejectPrompt(${prompt.id})" 
                    class="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 transition-colors"
                >
                    Reject
                </button>
                <button 
                    onclick="viewPrompt('${prompt.gist_url}')" 
                    class="px-4 py-2 rounded-lg bg-surface-700 hover:bg-surface-600 transition-colors"
                >
                    View Full
                </button>
            </div>
        </div>
    `;
}

async function updateSetting(key, value) {
    try {
        const response = await fetch(`${API_BASE}/admin/settings`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${adminToken}`
            },
            body: JSON.stringify({ [key]: value.toString() })
        });
        
        if (!response.ok) {
            throw new Error('Failed to update setting');
        }
    } catch (error) {
        alert('Error updating setting: ' + error.message);
    }
}

async function approvePrompt(id) {
    try {
        const response = await fetch(`${API_BASE}/admin/approve/${id}`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${adminToken}`
            }
        });
        
        if (response.ok) {
            showAdmin();
        } else {
            alert('Failed to approve prompt');
        }
    } catch (error) {
        alert('Error approving prompt: ' + error.message);
    }
}

async function rejectPrompt(id) {
    if (!confirm('Are you sure you want to reject this submission?')) {
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/admin/reject/${id}`, {
            method: 'DELETE',
            headers: {
                'Authorization': `Bearer ${adminToken}`
            }
        });
        
        if (response.ok) {
            showAdmin();
        } else {
            alert('Failed to reject prompt');
        }
    } catch (error) {
        alert('Error rejecting prompt: ' + error.message);
    }
}

function adminLogout() {
    adminToken = '';
    localStorage.removeItem('admin_token');
    showAdmin();
}

// Utility functions
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function escapeJs(text) {
    return text.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\${/g, '\\${');
}

function formatDate(dateString) {
    if (!dateString) return 'N/A';
    try {
        const date = new Date(dateString);
        const now = new Date();
        const diffMs = now - date;
        const diffMins = Math.floor(diffMs / 60000);
        const diffHours = Math.floor(diffMs / 3600000);
        const diffDays = Math.floor(diffMs / 86400000);
        
        if (diffMins < 1) {
            return 'just now';
        } else if (diffMins < 60) {
            return `${diffMins} ${diffMins === 1 ? 'minute' : 'minutes'} ago`;
        } else if (diffHours < 24) {
            return `${diffHours} ${diffHours === 1 ? 'hour' : 'hours'} ago`;
        } else if (diffDays < 7) {
            return `${diffDays} ${diffDays === 1 ? 'day' : 'days'} ago`;
        } else {
            return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
        }
    } catch (e) {
        return dateString;
    }
}

