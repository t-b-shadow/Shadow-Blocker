## Summary
<!-- Briefly describe what this PR changes and why. -->

## Type of Change
- [ ] Bug fix
- [ ] New feature / shield
- [ ] Filter rules / YouTube / cosmetic logic update
- [ ] Documentation / build / CI improvement

## Verification Checklist
- [ ] `npm test` passes (`pass 12, fail 0` or updated tests pass)
- [ ] `npm run build-dist` builds `dist/chrome/` and `dist/firefox/` cleanly without errors
- [ ] Syntax checks (`node --check`) pass on modified JS files
- [ ] Verified live in Chrome (`dist/chrome/`) and/or Firefox (`dist/firefox/`)
- [ ] Confirmed zero `eval()` / remote script execution usage and valid MV3 quotas
