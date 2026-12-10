---
name: deploy-vercel
description: >-
  Triển khai hoặc cập nhật nhanh website portfolio ThS. Trần Hoà Yên lên Vercel Production.
  Kích hoạt ngay khi người dùng yêu cầu "Cập nhật web lên Vercel" hoặc yêu cầu deploy/cập nhật bản mới lên Vercel.
---

# Cập nhật Website Portfolio lên Vercel Production

Dự án đã được liên kết sẵn với Vercel project `tran-hoa-yen-portfolio` (tài khoản `yentran3866-6437`, domain chính thức `https://tran-hoa-yen-portfolio.vercel.app`).

## Quy trình thực thi nhanh

1. Chạy lệnh triển khai trực tiếp lên Production tại `/Users/tranhoayen/Desktop/Profolio Y`:
   ```bash
   export PATH="$HOME/.local/node/bin:$PATH"
   vercel --prod --yes
   ```
2. Xác minh trạng thái hoạt động:
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" https://tran-hoa-yen-portfolio.vercel.app
   ```
3. Báo lại cho người dùng đường dẫn chính thức: `https://tran-hoa-yen-portfolio.vercel.app`.
