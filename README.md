# 💧 Bom Nước

Game đặt bom nước nhiều người chơi, chơi được trên trình duyệt máy tính và điện thoại.

## Chạy

```bash
npm install
npm start
```

Mở `http://localhost:3000`. Người chơi khác trong cùng mạng mở `http://<IP-máy-bạn>:3000`.
Đổi cổng bằng biến môi trường `PORT`.

## Chế độ
- **Chơi với máy**: chạy ngay trong trình duyệt, không cần server (đấu đơn 1 vs 3, hoặc đấu đôi cùng máy).
- **2 người cùng máy**: 1 vs 1, hợp sức đấu 2 máy, đấu đôi (mỗi người + 1 máy) hoặc hỗn chiến cùng 2 máy.
- **Ghép phòng ngẫu nhiên**: vào một phòng ghép đang chờ cùng chế độ. Phòng tự bắt đầu sau vài giây, chỗ trống sẽ là máy.
- **Tạo phòng**: tạo phòng (công khai hoặc riêng) với mã 4 ký tự, gửi mã cho bạn bè. Chủ phòng có thể thêm máy, mời người ra và bắt đầu trận. Mỗi phòng tối đa 4 người.

## Điều khiển

**Chơi 1 người (với máy hoặc trực tuyến)**

| Hành động | Bàn phím | Điện thoại |
|---|---|---|
| Di chuyển | Mũi tên / WASD | Cần điều hướng ảo |
| Đặt bom | Space (hoặc 1) | 💣 |
| Mở khiên | 2 | 🛡️ |
| Đặt chướng ngại | 3 | 🧱 |
| Dùng thuốc hồi sinh | 4 (khi trọng thương, phím kỹ năng nào cũng được) | 👼 |

**2 người cùng máy**: phím đặt bom cố định là **Shift trái** (P1) và **Shift phải** (P2). Các phím còn lại, kể cả phím di chuyển, mỗi người tự chọn trong mục *⌨️ Cài đặt phím* ở trang chủ; trình duyệt sẽ nhớ lựa chọn. Mặc định: P1 dùng W A S D + 2 3 4, P2 dùng mũi tên + 8 9 0. Trên điện thoại / máy tính bảng, P2 dùng bộ điều khiển ở mép trên màn hình (ngồi đối diện).

## Luật
- Bản đồ 10×10, có sẵn chướng ngại phá được (trừ khu vực xuất phát).
- Bom nổ sau 3 giây, hình dấu cộng dài 3 ô (bom ở giữa, mỗi nhánh 1 ô); vật phẩm 💦 tăng mỗi nhánh thêm 1 ô. Bom gây nổ dây chuyền.
- Trúng bom khi không có khiên → **trọng thương**. Khiên tồn tại 3 giây (hồi chiêu 10 giây); mỗi quả bom chạm khiên trừ 10% máu tối đa, hết máu → trọng thương.
- Chướng ngại đặt ở ô ngay trước mặt (hồi chiêu 5 giây), không ai đi qua được, chặn 100% một lần nổ rồi vỡ; nếu không bị phá thì tồn tại đến hết trận.
- Trọng thương: có 10 giây để dùng 👼 thuốc hồi sinh hoặc được đồng đội chạm vào cứu (đấu đôi), nếu không sẽ chết. Hồi sinh với 50% máu.
- Vật phẩm: 40% rơi từ chướng ngại có sẵn, 10% từ chướng ngại người chơi đặt: 👼 hồi sinh, 💦 tầm nổ, 👟 tốc độ, 🎈 thêm bom, ❤️ hồi 35% máu.
- Bom làm hại tất cả mọi người kể cả chính người đặt, trừ đồng đội của người đặt.
- Trận kết thúc khi mọi đối thủ đã chết; thành viên cuối của các đội chết cùng lúc → **Hòa**.

Thông số có thể chỉnh trong `CFG` ở `public/engine.js`.

## Cấu trúc
- `server.js`: server HTTP + WebSocket, phòng chơi, ghép ngẫu nhiên. Server giữ logic trận đấu (30 tick/giây).
- `public/engine.js`: logic trò chơi + AI máy, dùng chung cho server và trình duyệt.
- `public/client.js`: giao diện, vẽ canvas, điều khiển bàn phím và cảm ứng.

## Đưa lên web

**Cách A – Chỉ chơi với máy và 2 người cùng máy (web tĩnh, miễn phí, nhanh nhất)**
1. Vào https://app.netlify.com/drop (đăng nhập bằng tài khoản Netlify hoặc GitHub).
2. Kéo thả **thư mục `public`** vào trang.
3. Netlify trả về đường link dạng `https://ten-ngau-nhien.netlify.app`; đổi tên trong *Site configuration → Change site name*.
Mục "Trực tuyến" sẽ báo ngoại tuyến vì web tĩnh không chạy được server.

**Cách B – Đầy đủ, có phòng chơi trực tuyến (cần dịch vụ chạy Node.js + WebSocket, ví dụ Render)**
1. Tạo một repository trên GitHub và tải toàn bộ thư mục dự án lên (không cần `node_modules`).
2. Vào https://render.com → *New* → *Web Service* → chọn repository vừa tạo.
3. Cấu hình: Runtime **Node**, Build Command `npm install`, Start Command `npm start`, gói **Free**.
4. Bấm *Create Web Service*, chờ vài phút; Render cấp đường link `https://ten-cua-ban.onrender.com`.
Gói miễn phí của Render tự "ngủ" khi không có ai truy cập, lần mở đầu tiên có thể chờ khoảng 1 phút.
Các dịch vụ tương tự: Railway, Fly.io, hoặc máy chủ riêng (VPS) chạy `npm install && npm start` (dùng biến `PORT` để đổi cổng).
