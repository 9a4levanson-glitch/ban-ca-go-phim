# Bắn cá luyện gõ phím: máy chủ riêng

Bộ này chạy game trên máy chủ của bạn. Trên máy chủ riêng, **ai có link cũng vào chơi được**, không cần tài khoản Claude:
- Trang game: thư mục `public/`
- Phòng đấu trực tuyến theo mã phòng (WebSocket `/ws`)
- Bảng xếp hạng chung, lưu trong file `data/scores.json`

## 1. Chạy trên máy tính của bạn

1. Cài **Node.js** bản LTS (18 trở lên) từ https://nodejs.org
2. Giải nén thư mục này, mở Terminal/PowerShell ngay trong thư mục.
3. Chạy:
   ```
   npm install
   npm start
   ```
4. Mở trình duyệt: **http://localhost:3000**

Màn hình sẽ in thêm địa chỉ kiểu `http://192.168.1.25:3000`. Bạn bè **dùng chung Wi-Fi/mạng LAN** mở địa chỉ đó là chơi chung được.
Trên Windows, nếu máy khác không vào được, hãy cho phép Node.js qua Windows Firewall (cửa sổ hỏi lần đầu chạy, chọn "Allow").

Muốn đổi cổng: `PORT=8080 npm start` (trên Windows PowerShell: `$env:PORT=8080; npm start`).

## 2. Gửi link cho bạn bè qua Internet

**Cách nhanh (máy bạn phải đang bật):** dùng đường hầm Cloudflare, không cần mở cổng router:
```
npx cloudflared tunnel --url http://localhost:3000
```
Lệnh in ra một link `https://....trycloudflare.com`, gửi link đó cho bạn bè. Link đổi mỗi lần chạy lại.

**Cách lâu dài:** đưa lên một dịch vụ chạy Node.js:
- **Render.com / Railway.app**: tạo "Web Service" từ thư mục này (đưa lên GitHub trước).
  Build command: `npm install`, Start command: `npm start`.
  Lưu ý: gói miễn phí có thể "ngủ" khi không ai dùng, và file điểm có thể bị xóa khi dịch vụ khởi động lại, trừ khi bạn gắn ổ đĩa lưu trữ (persistent disk) vào thư mục `data/`.
- **VPS (Ubuntu…)**: cài Node.js, chạy bằng `pm2`:
  ```
  npm install && npm install -g pm2
  pm2 start server.js --name ban-ca
  pm2 save
  ```
- **Docker**:
  ```
  docker build -t ban-ca .
  docker run -d -p 3000:3000 -v ban-ca-data:/app/data --name ban-ca ban-ca
  ```

Nếu đặt sau **Nginx**, nhớ bật WebSocket:
```
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
}
```

## 3. Đấu trực tuyến
- Mọi người mở link, chọn **Đấu trực tuyến**, game tự vào phòng chung.
- Phòng riêng: thêm mã vào cuối link, ví dụ `https://ten-mien-cua-ban/#lop12a`.
- Bất kỳ ai trong phòng cũng bấm **Bắt đầu trận cho cả phòng** được.

## 4. Quản lý
- Xóa toàn bộ bảng xếp hạng: tắt máy chủ, xóa file `data/scores.json`, chạy lại.
- Cập nhật game: thay file `public/index.html` bằng bản mới (không cần khởi động lại).
- Giới hạn mặc định: 50 người/phòng, 5.000 người trên bảng xếp hạng (sửa ở đầu `server.js`).
- Hồ sơ, thành tích, ngọc trai, cài đặt của từng người được lưu trong trình duyệt của chính họ.
