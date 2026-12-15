# Quy tắc cho Claude

## Phiên bản app: tăng 1 mỗi lần push lên GitHub

- Phiên bản nằm trong `app-version.json`, dạng `YYYY.MMDD.SỐ` (vd `2026.1215.0001` = lần push đầu tiên ngày 15/12/2026, theo giờ Việt Nam), hiện ở **Cá nhân → 📦 Phiên bản** kèm giờ build và mã commit.
- **Mỗi lần push lên GitHub (`master`) phải tăng đúng 1**: chạy `npm run version:bump` rồi commit `app-version.json` cùng với thay đổi, *trước* khi push. Một lần push là một số, dù lần đó có nhiều commit.
- Trong cùng một ngày, số cuối tăng dần `0001`, `0002`, …; sang ngày mới script tự đổi phần ngày và đếm lại từ `0001`. Chạy script đúng ngày push: nếu đã tăng số mà hôm khác mới push thì chạy lại.
- Hook `.githooks/pre-push` (bật bằng `npm install` hoặc `npm run prepare`) là lưới an toàn: nếu lần push chưa tăng số, hook tự tăng trong một commit riêng và chặn push. Khi đó push lại một lần nữa.
- Khi báo đã push, nêu số phiên bản mới để người dùng đối chiếu với **Cá nhân → 📦 Phiên bản**.
