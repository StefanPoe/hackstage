# Hackstage

Built with a 4-laptop Antigravity AI fleet (1 Boss MacBook + 2 MacBook Air workers + 1 Windows i9 worker).

## Morning Startup Checklist (30 seconds)
1. **Tailscale:** Confirm Tailscale shows **Connected** on all 4 laptops.
2. **Start workers:**
   - On **`mac2`** & **`mac3`** (Terminal):
     ```bash
     caffeinate -d bash ~/hackathon_worker.sh
     ```
   - On **`win-i9`** (PowerShell):
     ```powershell
     powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\hackathon_worker.ps1"
     ```
3. **On Boss MacBook:** Open this folder (`hackstage`) as your active workspace in Antigravity and tell the agent to ping the fleet!
