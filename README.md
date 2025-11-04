# Caido Shift Agent Prompt Store

A centralized repository for sharing and discovering community-contributed prompt agents compatible with the Caido HTTP proxy's Shift Agents feature.

## Features

- **Centralized Discovery**: Browse and search community-contributed prompts
- **Easy Submission**: Submit new prompts via GitHub Gists
- **Real-time Sync**: Automatic synchronization with GitHub Gists (hourly)
- **Admin Control**: Token-authenticated admin interface for content moderation
- **Caido-Inspired Design**: Dark, professional aesthetic with Tailwind CSS

## Quick Start

### Docker Deployment

1. **Build and run the container:**
   ```bash
   docker build -t shift-agents-store .
   docker run -d -p 5000:5000 --name shift-agents-store shift-agents-store
   ```

2. **Check the logs for the admin token:**
   ```bash
   docker logs shift-agents-store
   ```
   Look for the line that says `ADMIN TOKEN: <token>`. Save this token securely!

3. **Access the application:**
   - Open your browser to `http://localhost:5000`
   - Admin panel: `http://localhost:5000?view=admin`

### Environment Variables (Optional)

Create a `.env` file or pass environment variables to Docker:

```bash
# Optional: GitHub Personal Access Token for higher API rate limits
GH_PAT=your_github_personal_access_token

# Optional: reCAPTCHA configuration (if you want to enable captcha)
RECAPTCHA_SITE_KEY=your_recaptcha_site_key
RECAPTCHA_SECRET_KEY=your_recaptcha_secret_key
```

Run with environment variables:
```bash
docker run -d -p 5000:5000 \
  -e GH_PAT=your_token \
  -e RECAPTCHA_SITE_KEY=your_site_key \
  -e RECAPTCHA_SECRET_KEY=your_secret_key \
  --name shift-agents-store shift-agents-store
```

## Usage

### Submitting a Prompt

1. Create a GitHub Gist with at least one `.md` file containing your prompt
2. Navigate to the Submit page (`?view=submit`)
3. Fill out the form with:
   - Author Name (required)
   - GitHub Gist URL (required)
   - Tags (optional, max 5)
   - Social links (optional)
4. Submit the form

### Admin Interface

1. Access the admin panel at `?view=admin`
2. Log in with the admin token (printed on container startup)
3. Configure settings:
   - **Captcha Enabled**: Require reCAPTCHA for submissions
   - **Approval Required Mode**: Require manual approval for all submissions
4. Approve or reject pending submissions

### Viewing Prompts

- **Store View**: Browse all approved prompts with search and filtering
- **Prompt Detail**: Click on any prompt to view full content (real-time from GitHub)
- **Copy Prompt**: Use the "Copy Prompt" button to copy the raw Markdown content

## API Endpoints

### Public Endpoints

- `GET /api/prompts` - Get all approved prompts
- `GET /api/prompt/<gist_ref>` - Get a specific prompt by Gist reference
- `GET /api/stats` - Get statistics (tags, authors) for filtering
- `GET /api/config` - Get public configuration (reCAPTCHA site key)
- `POST /api/submit` - Submit a new prompt

### Admin Endpoints (Require Authorization Header)

- `GET /api/admin/settings` - Get admin settings
- `POST /api/admin/settings` - Update admin settings
- `GET /api/admin/pending` - Get pending submissions
- `POST /api/admin/approve/<id>` - Approve a pending submission
- `DELETE /api/admin/reject/<id>` - Reject (delete) a pending submission
- `POST /api/admin/refresh_token` - Refresh admin token

## Database

The application uses SQLite (`prompts.db`) stored in the container. The database is automatically initialized on first run.

### Schema

- **prompts**: Stores all prompt submissions
- **settings**: Stores admin configuration
- **admin**: Stores the admin token

## Background Tasks

A background thread runs every hour (60 minutes) to:
- Sync Gist data (description, stars, content)
- Remove prompts if Gists are deleted or made private
- Remove prompts after 3 consecutive sync failures

## Development

### Local Development

1. Install dependencies:
   ```bash
   pip install -r requirements.txt
   ```

2. Run the application:
   ```bash
   python app.py
   ```

3. Access at `http://localhost:5000`

### Project Structure

```
.
├── app.py              # Flask application
├── requirements.txt    # Python dependencies
├── Dockerfile         # Docker configuration
├── static/            # Frontend files
│   ├── index.html     # Main HTML file
│   ├── app.js         # Frontend JavaScript
│   └── styles.css     # Custom CSS
└── prompts.db         # SQLite database (created on first run)
```

## License

This project is open source and available for use by the community.

