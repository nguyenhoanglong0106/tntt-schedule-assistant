# Quy tắc cho Claude

## Phiên bản app: tăng 1 mỗi lần push lên GitHub

- Phiên bản nằm trong `app-version.json`, dạng `NĂM.0.SỐ` (vd `2026.0.0001`), hiện ở **Cá nhân → 📦 Phiên bản** kèm giờ build và mã commit.
- **Mỗi lần push lên GitHub (`master`) phải tăng đúng 1**: chạy `npm run version:bump` rồi commit `app-version.json` cùng với thay đổi, *trước* khi push. Một lần push là một số, dù lần đó có nhiều commit.
- Sang năm mới, script tự chuyển về `NĂM_MỚI.0.0001`. Số ở giữa chỉ đổi khi người dùng yêu cầu.
- Hook `.githooks/pre-push` (bật bằng `npm install` hoặc `npm run prepare`) là lưới an toàn: nếu lần push chưa tăng số, hook tự tăng trong một commit riêng và chặn push. Khi đó push lại một lần nữa.
- Khi báo đã push, nêu số phiên bản mới để người dùng đối chiếu với **Cá nhân → 📦 Phiên bản**.
