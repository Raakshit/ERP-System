## AUTH TESTING PLAYBOOK ##

Step 1: MongoDB Verification
- Verify users.email index is unique
- Verify admin user exists with bcrypt hash starting with $2b$
- Verify TTL index on password_reset_tokens.expires_at

Step 2: API Testing
- POST /api/auth/login with admin credentials → 200 + sets access_token + refresh_token cookies
- GET /api/auth/me with cookies → 200, returns user
- POST /api/auth/logout → clears cookies
- Brute force: 5 failed attempts → 423/429 lockout

Step 3: Role-based access
- Checker token cannot access admin endpoints (e.g., POST /api/components)
- Admin token can access all endpoints
