import os
import re
import sqlite3
import hashlib
import secrets
import threading
import time
from datetime import datetime
from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
import requests
from dotenv import load_dotenv

load_dotenv()

app = Flask(__name__, static_folder='static', static_url_path='/static')
CORS(app)

# Configuration
DATABASE = 'prompts.db'
GH_PAT = os.getenv('GH_PAT', '')
RECAPTCHA_SECRET_KEY = os.getenv('RECAPTCHA_SECRET_KEY', '')
RECAPTCHA_SITE_KEY = os.getenv('RECAPTCHA_SITE_KEY', '')
GITHUB_API_BASE = 'https://api.github.com'
GIST_SYNC_INTERVAL = 3600  # 60 minutes in seconds

# Validation regexes
REGEX_AUTHOR_NAME = r'^[a-zA-Z\s\.\-\']{2,100}$'
REGEX_TAG = r'^[a-zA-Z\-_]{1,64}$'
REGEX_X_HANDLE = r'^@?[a-zA-Z0-9_]{1,15}$'
REGEX_LINKEDIN = r'^https?:\/\/(www\.)?linkedin\.com\/.*$'
REGEX_DISCORD = r'^[a-z0-9\._\-]{2,32}$'
REGEX_EMAIL = r'^[a-zA-Z0-9\._\-\+]{1,64}@[a-zA-Z0-9\.\-]{1,64}\.[a-zA-Z]{2,10}$'
REGEX_GIST_URL = r'gist\.github\.com/([a-zA-Z0-9_-]+)/([a-f0-9]+)'
REGEX_GITHUB_USERNAME = r'^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$'  # GitHub username: 1-39 chars, alphanumeric and hyphens, can't start/end with hyphen
REGEX_GIST_ID = r'^[a-f0-9]{32}$'  # GitHub Gist ID: exactly 32 hex characters

def get_db():
    """Get database connection"""
    conn = sqlite3.connect(DATABASE)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    """Initialize database schema and admin token"""
    conn = get_db()
    cursor = conn.cursor()
    
    # Create prompts table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS prompts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            gist_url TEXT UNIQUE NOT NULL,
            author_name TEXT NOT NULL,
            author_github TEXT NOT NULL,
            author_x TEXT,
            author_linkedin TEXT,
            author_discord TEXT,
            author_email TEXT,
            tags TEXT,
            gist_description TEXT,
            file_name TEXT,
            prompt_body TEXT,
            gist_stars INTEGER DEFAULT 0,
            is_approved BOOLEAN DEFAULT 0,
            consecutive_sync_failures INTEGER DEFAULT 0,
            last_checked DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    
    # Create settings table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
    ''')
    
    # Create admin table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS admin (
            key TEXT PRIMARY KEY,
            token TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            last_refreshed DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    
    # Initialize default settings (only if they don't exist)
    cursor.execute('''
        INSERT OR IGNORE INTO settings (key, value) VALUES 
        ('captcha_enabled', 'false'),
        ('approval_required', 'false')
    ''')
    
    # Generate admin token if it doesn't exist
    cursor.execute('SELECT token FROM admin WHERE key = ?', ('ADMIN_TOKEN',))
    if not cursor.fetchone():
        token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        cursor.execute('''
            INSERT INTO admin (key, token) VALUES (?, ?)
        ''', ('ADMIN_TOKEN', token_hash))
        print(f"\n{'='*60}")
        print(f"ADMIN TOKEN: {token}")
        print(f"{'='*60}")
        print("Save this token securely! It will be required for admin access.")
        print(f"{'='*60}\n")
    
    conn.commit()
    conn.close()

def parse_gist_url(url):
    """Extract canonical username/id from Gist URL with strict validation"""
    match = re.search(REGEX_GIST_URL, url)
    if not match:
        return None
    username, gist_id = match.groups()
    
    # Strong validation: GitHub username format (1-39 chars, alphanumeric and hyphens)
    if not re.match(REGEX_GITHUB_USERNAME, username):
        return None
    
    # Strong validation: Gist ID must be exactly 32 hex characters
    if not re.match(REGEX_GIST_ID, gist_id.lower()):
        return None
    
    return f"{username}/{gist_id}"

def fetch_gist(gist_ref):
    """Fetch Gist data from GitHub API
    gist_ref can be in format 'username/id' or just 'id'
    All inputs are strictly validated before use in API paths.
    """
    if not gist_ref:
        return {'status': 'error', 'error': 'Invalid Gist reference'}
    
    # Extract just the ID from gist_ref (which might be 'username/id' or just 'id')
    gist_id = gist_ref.split('/')[-1]
    
    # Strong validation: Gist ID must be exactly 32 hex characters (SHA-1 hash format)
    if not re.match(REGEX_GIST_ID, gist_id.lower()):
        return {'status': 'error', 'error': 'Invalid Gist ID format - must be 32 hex characters'}
    
    # If gist_ref contains username/id format, validate username too
    if '/' in gist_ref:
        parts = gist_ref.split('/')
        if len(parts) == 2:
            username = parts[0]
            # Strong validation: GitHub username format
            if not re.match(REGEX_GITHUB_USERNAME, username):
                return {'status': 'error', 'error': 'Invalid GitHub username format'}
    
    headers = {
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    }
    if GH_PAT:
        headers['Authorization'] = f'token {GH_PAT}'
    
    url = f"{GITHUB_API_BASE}/gists/{gist_id}"
    try:
        response = requests.get(url, headers=headers, timeout=10)
        if response.status_code == 404:
            # Check if it might be a secret Gist that requires authentication
            if not GH_PAT:
                return {'status': 'error', 'error': 'Gist not found or is secret. Secret Gists require a GitHub Personal Access Token (GH_PAT) to be configured. Please make the Gist public or configure GH_PAT in the Docker environment.'}
            return {'status': 'deleted', 'error': 'Gist not found (404)'}
        if response.status_code == 403:
            return {'status': 'private', 'error': 'Gist is private or access forbidden (403). If this is your Gist, ensure your GH_PAT has the correct permissions.'}
        if response.status_code == 401:
            return {'status': 'error', 'error': 'GitHub API authentication failed (401). Please check your GH_PAT token.'}
        response.raise_for_status()
        return {'status': 'ok', 'data': response.json()}
    except requests.exceptions.Timeout:
        return {'status': 'error', 'error': 'Request timeout - GitHub API took too long to respond'}
    except requests.exceptions.ConnectionError:
        return {'status': 'error', 'error': 'Connection error - Could not reach GitHub API'}
    except requests.exceptions.HTTPError as e:
        return {'status': 'error', 'error': f'HTTP error {e.response.status_code}: {e.response.text[:200]}'}
    except requests.exceptions.RequestException as e:
        return {'status': 'error', 'error': f'Request failed: {str(e)}'}
    except Exception as e:
        return {'status': 'error', 'error': f'Unexpected error: {str(e)}'}

def extract_first_md_file(gist_data):
    """Extract the first .md file from Gist files"""
    files = gist_data.get('files', {})
    for filename, file_data in files.items():
        if filename.endswith('.md'):
            return filename, file_data.get('content', '')
    return None, None

def verify_recaptcha(token):
    """Verify reCAPTCHA token with Google"""
    if not RECAPTCHA_SECRET_KEY:
        return True  # If not configured, skip verification
    
    try:
        response = requests.post(
            'https://www.google.com/recaptcha/api/siteverify',
            data={
                'secret': RECAPTCHA_SECRET_KEY,
                'response': token
            },
            timeout=5
        )
        result = response.json()
        return result.get('success', False)
    except:
        return False

def require_admin_token(f):
    """Decorator to require admin token"""
    def decorated_function(*args, **kwargs):
        auth_header = request.headers.get('Authorization', '')
        if not auth_header:
            return jsonify({'error': 'Missing Authorization header'}), 401
        
        token = auth_header.replace('Bearer ', '').strip()
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute('SELECT token FROM admin WHERE key = ?', ('ADMIN_TOKEN',))
        row = cursor.fetchone()
        conn.close()
        
        if not row or row[0] != token_hash:
            return jsonify({'error': 'Invalid admin token'}), 401
        
        return f(*args, **kwargs)
    decorated_function.__name__ = f.__name__
    return decorated_function

# API Routes

@app.route('/')
def index():
    """Serve the main HTML file"""
    return send_from_directory('static', 'index.html')

@app.route('/api/submit', methods=['POST'])
def submit_prompt():
    """Submit a new prompt"""
    data = request.json
    
    # Validate inputs
    author_name = data.get('author_name', '').strip()
    if not re.match(REGEX_AUTHOR_NAME, author_name):
        return jsonify({'error': 'Invalid author name'}), 400
    
    gist_url = data.get('gist_url', '').strip()
    gist_ref = parse_gist_url(gist_url)
    if not gist_ref:
        return jsonify({'error': 'Invalid Gist URL format'}), 400
    
    author_github = gist_ref.split('/')[0]
    
    # Validate tags
    tags_str = data.get('tags', '').strip()
    tags = [t.strip() for t in tags_str.split(',') if t.strip()] if tags_str else []
    if len(tags) > 5:
        return jsonify({'error': 'Maximum 5 tags allowed'}), 400
    for tag in tags:
        if not re.match(REGEX_TAG, tag):
            return jsonify({'error': f'Invalid tag format: {tag}'}), 400
    
    # Validate optional fields
    author_x = data.get('author_x', '').strip()
    if author_x and not re.match(REGEX_X_HANDLE, author_x):
        return jsonify({'error': 'Invalid X (Twitter) handle'}), 400
    
    author_linkedin = data.get('author_linkedin', '').strip()
    if author_linkedin and not re.match(REGEX_LINKEDIN, author_linkedin):
        return jsonify({'error': 'Invalid LinkedIn URL'}), 400
    
    author_discord = data.get('author_discord', '').strip()
    if author_discord and not re.match(REGEX_DISCORD, author_discord):
        return jsonify({'error': 'Invalid Discord handle'}), 400
    
    author_email = data.get('author_email', '').strip()
    if author_email:
        if len(author_email) < 5 or len(author_email) > 128:
            return jsonify({'error': 'Email must be between 5 and 128 characters'}), 400
        if not re.match(REGEX_EMAIL, author_email):
            return jsonify({'error': 'Invalid email format'}), 400
    
    # Check reCAPTCHA if enabled
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute('SELECT value FROM settings WHERE key = ?', ('captcha_enabled',))
    captcha_enabled = cursor.fetchone()[0] == 'true'
    
    if captcha_enabled:
        recaptcha_token = data.get('recaptcha_token', '')
        if not recaptcha_token or not verify_recaptcha(recaptcha_token):
            conn.close()
            return jsonify({'error': 'reCAPTCHA verification failed'}), 400
    
    # Fetch Gist
    gist_result = fetch_gist(gist_ref)
    if gist_result['status'] != 'ok':
        error_msg = gist_result.get('error', 'Failed to fetch Gist or Gist is not accessible')
        print(f"Gist fetch error for {gist_ref}: {error_msg}")
        conn.close()
        return jsonify({'error': error_msg}), 400
    
    gist_data = gist_result['data']
    filename, prompt_body = extract_first_md_file(gist_data)
    
    if not filename:
        conn.close()
        return jsonify({'error': 'Gist must contain at least one .md file'}), 400
    
    # Check if approval is required
    cursor.execute('SELECT value FROM settings WHERE key = ?', ('approval_required',))
    approval_required = cursor.fetchone()[0] == 'true'
    is_approved = 0 if approval_required else 1
    
    # Check if Gist already exists
    cursor.execute('SELECT id FROM prompts WHERE gist_url = ?', (gist_ref,))
    existing = cursor.fetchone()
    
    if existing:
        conn.close()
        return jsonify({'error': 'This Gist is already submitted'}), 400
    
    # Insert prompt
    cursor.execute('''
        INSERT INTO prompts (
            gist_url, author_name, author_github, author_x, author_linkedin,
            author_discord, author_email, tags, gist_description, file_name,
            prompt_body, gist_stars, is_approved, last_checked
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ''', (
        gist_ref, author_name, author_github, author_x or None,
        author_linkedin or None, author_discord or None, author_email or None,
        ','.join(tags), gist_data.get('description', ''),
        filename, prompt_body, gist_data.get('stargazers_count', 0),
        is_approved, datetime.now()
    ))
    
    conn.commit()
    prompt_id = cursor.lastrowid
    conn.close()
    
    return jsonify({
        'success': True,
        'prompt_id': prompt_id,
        'approved': bool(is_approved),
        'message': 'Prompt submitted successfully' if is_approved else 'Prompt submitted and pending approval'
    }), 201

@app.route('/api/prompts', methods=['GET'])
def get_prompts():
    """Get all approved prompts"""
    conn = get_db()
    cursor = conn.cursor()
    
    cursor.execute('''
        SELECT * FROM prompts WHERE is_approved = 1 ORDER BY gist_stars DESC
    ''')
    
    prompts = []
    for row in cursor.fetchall():
        prompts.append({
            'id': row['id'],
            'gist_url': row['gist_url'],
            'author_name': row['author_name'],
            'author_github': row['author_github'],
            'author_x': row['author_x'],
            'author_linkedin': row['author_linkedin'],
            'author_discord': row['author_discord'],
            'author_email': row['author_email'],
            'tags': row['tags'].split(',') if row['tags'] else [],
            'gist_description': row['gist_description'],
            'file_name': row['file_name'],
            'prompt_body': row['prompt_body'],
            'gist_stars': row['gist_stars'],
            'created_at': row['created_at'],
            'last_checked': row['last_checked']
        })
    
    conn.close()
    return jsonify(prompts)

@app.route('/api/prompt/<path:gist_ref>', methods=['GET'])
def get_prompt(gist_ref):
    """Get a specific prompt by Gist reference with strict validation"""
    if not gist_ref:
        return jsonify({'error': 'Invalid Gist reference'}), 400
    
    # Strong validation: Validate format and sanitize before use
    parts = gist_ref.split('/')
    if len(parts) == 2:
        # Format: username/id
        username, gist_id = parts
        # Strong validation: GitHub username format
        if not re.match(REGEX_GITHUB_USERNAME, username):
            return jsonify({'error': 'Invalid GitHub username format'}), 400
        # Strong validation: Gist ID format
        if not re.match(REGEX_GIST_ID, gist_id.lower()):
            return jsonify({'error': 'Invalid Gist ID format'}), 400
        gist_ref = f"{username}/{gist_id}"
    elif len(parts) == 1:
        # Format: id only
        gist_id = parts[0]
        # Strong validation: Gist ID format
        if not re.match(REGEX_GIST_ID, gist_id.lower()):
            return jsonify({'error': 'Invalid Gist ID format'}), 400
        gist_ref = gist_id
    else:
        return jsonify({'error': 'Invalid Gist reference format'}), 400
    
    conn = get_db()
    cursor = conn.cursor()
    
    cursor.execute('SELECT * FROM prompts WHERE gist_url = ? AND is_approved = 1', (gist_ref,))
    row = cursor.fetchone()
    conn.close()
    
    if not row:
        return jsonify({'error': 'Prompt not found'}), 404
    
    return jsonify({
        'id': row['id'],
        'gist_url': row['gist_url'],
        'author_name': row['author_name'],
        'author_github': row['author_github'],
        'author_x': row['author_x'],
        'author_linkedin': row['author_linkedin'],
        'author_discord': row['author_discord'],
        'author_email': row['author_email'],
        'tags': row['tags'].split(',') if row['tags'] else [],
        'gist_description': row['gist_description'],
        'file_name': row['file_name'],
        'prompt_body': row['prompt_body'],
        'gist_stars': row['gist_stars'],
        'created_at': row['created_at'],
        'last_checked': row['last_checked']
    })

@app.route('/api/stats', methods=['GET'])
def get_stats():
    """Get statistics for filtering (tags, authors)"""
    conn = get_db()
    cursor = conn.cursor()
    
    # Get all tags
    cursor.execute('SELECT tags FROM prompts WHERE is_approved = 1 AND tags IS NOT NULL AND tags != ""')
    all_tags = []
    for row in cursor.fetchall():
        all_tags.extend([t.strip() for t in row['tags'].split(',') if t.strip()])
    
    # Get all authors
    cursor.execute('SELECT DISTINCT author_name FROM prompts WHERE is_approved = 1')
    authors = [row['author_name'] for row in cursor.fetchall()]
    
    # Count tags
    tag_counts = {}
    for tag in all_tags:
        tag_counts[tag] = tag_counts.get(tag, 0) + 1
    
    conn.close()
    return jsonify({
        'tags': tag_counts,
        'authors': sorted(authors)
    })

@app.route('/api/config', methods=['GET'])
def get_config():
    """Get public configuration (reCAPTCHA site key)"""
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute('SELECT value FROM settings WHERE key = ?', ('captcha_enabled',))
    row = cursor.fetchone()
    captcha_enabled = row and row['value'] == 'true'
    conn.close()
    
    return jsonify({
        'recaptcha_site_key': RECAPTCHA_SITE_KEY if captcha_enabled else '',
        'captcha_enabled': captcha_enabled
    })

# Admin routes

@app.route('/api/admin/settings', methods=['GET'])
@require_admin_token
def get_settings():
    """Get admin settings"""
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute('SELECT key, value FROM settings')
    settings = {row['key']: row['value'] for row in cursor.fetchall()}
    conn.close()
    return jsonify(settings)

@app.route('/api/admin/settings', methods=['POST'])
@require_admin_token
def update_settings():
    """Update admin settings"""
    data = request.json
    conn = get_db()
    cursor = conn.cursor()
    
    for key, value in data.items():
        cursor.execute('UPDATE settings SET value = ? WHERE key = ?', (str(value).lower(), key))
    
    conn.commit()
    conn.close()
    return jsonify({'success': True})

@app.route('/api/admin/pending', methods=['GET'])
@require_admin_token
def get_pending():
    """Get pending submissions"""
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute('SELECT * FROM prompts WHERE is_approved = 0')
    
    pending = []
    for row in cursor.fetchall():
        pending.append({
            'id': row['id'],
            'gist_url': row['gist_url'],
            'author_name': row['author_name'],
            'author_github': row['author_github'],
            'author_x': row['author_x'],
            'author_linkedin': row['author_linkedin'],
            'author_discord': row['author_discord'],
            'author_email': row['author_email'],
            'tags': row['tags'].split(',') if row['tags'] else [],
            'gist_description': row['gist_description'],
            'file_name': row['file_name'],
            'prompt_body': row['prompt_body'],
            'gist_stars': row['gist_stars'],
            'created_at': row['created_at']
        })
    
    conn.close()
    return jsonify(pending)

@app.route('/api/admin/approve/<int:prompt_id>', methods=['POST'])
@require_admin_token
def approve_prompt(prompt_id):
    """Approve a pending prompt"""
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute('UPDATE prompts SET is_approved = 1 WHERE id = ?', (prompt_id,))
    conn.commit()
    conn.close()
    return jsonify({'success': True})

@app.route('/api/admin/reject/<int:prompt_id>', methods=['DELETE'])
@require_admin_token
def reject_prompt(prompt_id):
    """Reject (delete) a pending prompt"""
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute('DELETE FROM prompts WHERE id = ?', (prompt_id,))
    conn.commit()
    conn.close()
    return jsonify({'success': True})

@app.route('/api/admin/refresh_token', methods=['POST'])
@require_admin_token
def refresh_token():
    """Refresh admin token"""
    new_token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(new_token.encode()).hexdigest()
    
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute('''
        UPDATE admin SET token = ?, last_refreshed = ? WHERE key = ?
    ''', (token_hash, datetime.now(), 'ADMIN_TOKEN'))
    conn.commit()
    conn.close()
    
    return jsonify({'token': new_token})

def sync_gists():
    """Background task to sync Gists"""
    while True:
        try:
            time.sleep(GIST_SYNC_INTERVAL)
            
            conn = get_db()
            cursor = conn.cursor()
            cursor.execute('SELECT id, gist_url, consecutive_sync_failures FROM prompts WHERE is_approved = 1')
            prompts = cursor.fetchall()
            
            for prompt in prompts:
                try:
                    prompt_id, gist_ref, failures = prompt
                    
                    # Strong validation: Validate gist_ref before using in API call
                    if not gist_ref:
                        print(f"Invalid gist_ref for prompt {prompt_id}: empty")
                        continue
                    
                    # Validate format
                    parts = gist_ref.split('/')
                    if len(parts) == 2:
                        username, gist_id = parts
                        if not re.match(REGEX_GITHUB_USERNAME, username) or not re.match(REGEX_GIST_ID, gist_id.lower()):
                            print(f"Invalid gist_ref format for prompt {prompt_id}: {gist_ref}")
                            continue
                    elif len(parts) == 1:
                        gist_id = parts[0]
                        if not re.match(REGEX_GIST_ID, gist_id.lower()):
                            print(f"Invalid gist_id format for prompt {prompt_id}: {gist_ref}")
                            continue
                    else:
                        print(f"Invalid gist_ref format for prompt {prompt_id}: {gist_ref}")
                        continue
                    
                    result = fetch_gist(gist_ref)
                    
                    if result['status'] == 'deleted' or result['status'] == 'private':
                        # Delete prompt
                        cursor.execute('DELETE FROM prompts WHERE id = ?', (prompt_id,))
                        conn.commit()
                        continue
                    
                    if result['status'] == 'error':
                        # Increment failure counter
                        new_failures = failures + 1
                        if new_failures >= 3:
                            # Delete after 3 consecutive failures
                            cursor.execute('DELETE FROM prompts WHERE id = ?', (prompt_id,))
                        else:
                            cursor.execute('''
                                UPDATE prompts SET consecutive_sync_failures = ? WHERE id = ?
                            ''', (new_failures, prompt_id))
                        conn.commit()
                        continue
                    
                    # Success - update Gist data
                    gist_data = result['data']
                    filename, prompt_body = extract_first_md_file(gist_data)
                    
                    if filename:
                        cursor.execute('''
                            UPDATE prompts SET
                                gist_description = ?,
                                file_name = ?,
                                prompt_body = ?,
                                gist_stars = ?,
                                consecutive_sync_failures = 0,
                                last_checked = ?
                            WHERE id = ?
                        ''', (
                            gist_data.get('description', ''),
                            filename,
                            prompt_body,
                            gist_data.get('stargazers_count', 0),
                            datetime.now(),
                            prompt_id
                        ))
                        conn.commit()
                except Exception as e:
                    print(f"Error syncing prompt {prompt_id}: {e}")
                    continue
            
            conn.close()
        except Exception as e:
            print(f"Error in sync_gists: {e}")
            time.sleep(60)  # Wait a minute before retrying

# Initialize database on startup
init_db()

# Start background sync thread
sync_thread = threading.Thread(target=sync_gists, daemon=True)
sync_thread.start()

if __name__ == '__main__':
    app.run(debug=True, host='0.0.0.0', port=5000)

