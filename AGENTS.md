# Quy tắc Triển khai & Cập nhật Website Portfolio lên Vercel

## Thông tin cấu hình dự án Vercel & Static CMS
- **Thư mục gốc dự án:** `/Users/tranhoayen/Desktop/Profolio Y`
- **Tên dự án Vercel (`projectName`):** `tran-hoa-yen-portfolio`
- **Tài khoản / Team Vercel:** `yentran3866-6437`
- **URL Production chính thức:** https://tran-hoa-yen-portfolio.vercel.app
- **Trang Quản trị Nội dung (Admin CMS):** https://tran-hoa-yen-portfolio.vercel.app/admin (kết nối GitHub REST API qua Fine-grained PAT của tài khoản `yentran3866-a11y`, lưu tại `localStorage`)
- **Cấu trúc dữ liệu Static CMS:**
  - `content/profile.json`: Tiểu sử, Hero, Học vấn, Giảng dạy & Điều hành, Liên hệ
  - `content/projects.json`: Danh mục & các Dự án / Tác phẩm tiêu biểu
  - `content/posts.json`: Danh sách và nội dung chi tiết các bài viết Chia sẻ
  - `public/images/uploads/`: Thư mục chứa hình ảnh tải lên trực tiếp từ trang quản trị `/admin`
- **Đường dẫn Node.js & Vercel CLI:** `~/.local/node/bin` (`vercel` đã được cấu hình trong `PATH`)
- **Các tệp cấu hình triển khai:** `vercel.json`, `.vercelignore`, `.vercel/project.json`

## Quy tắc cập nhật nhanh ("Cập nhật web lên Vercel")
Mỗi khi người dùng yêu cầu **"Cập nhật web lên Vercel"** (hoặc các yêu cầu tương đương như đẩy bản mới / deploy lại lên Vercel):
1. Đảm bảo `PATH` có `$HOME/.local/node/bin` và chạy trực tiếp tại thư mục gốc dự án:
   ```bash
   export PATH="$HOME/.local/node/bin:$PATH"
   vercel --prod --yes
   ```
2. Nếu người dùng vừa thêm tệp/ảnh mới vào dự án, đảm bảo ảnh web nằm trong `./public/images/uploads/` hoặc `./assets/` (không bị chặn bởi `.vercelignore`), còn các tài liệu `.docx` hoặc thư mục lưu trữ thô vẫn được loại trừ trong `.vercelignore`.
3. Kiểm tra nhanh phản hồi `HTTP 200` từ https://tran-hoa-yen-portfolio.vercel.app và https://tran-hoa-yen-portfolio.vercel.app/admin rồi gửi lại đường link chính thức cho người dùng.
