require("dotenv").config();
const express = require("express");
const cors = require("cors");
const bcrypt = require("bcrypt");
const db = require("./db");

const app = express();
app.use(cors());
app.use(express.json());

/* ================= REGISTER (EMPLOYEE SIGNUP) ================= */
/* Employees sign up -> pending approval */
app.post("/register", async (req, res) => {
  const { name, email, password } = req.body;

  const hashedPassword = await bcrypt.hash(password, 10);

  const sql = `
    INSERT INTO employees
    (name, email, password, role, hourly_rate, approved)
    VALUES (?, ?, ?, 'employee', 0, 0)
  `;

  db.query(sql, [name, email, hashedPassword], (err) => {
    if (err) return res.status(500).json(err);

    res.json({
      message: "Signup submitted. Waiting admin approval.",
    });
  });
});

/* ================= LOGIN ================= */
app.post("/login", (req, res) => {
  const { email, password } = req.body;

  const sql = "SELECT * FROM employees WHERE email = ?";

  db.query(sql, [email], async (err, results) => {
    if (err) return res.status(500).json({ message: "Server error" });

    if (results.length === 0) {
      return res.status(401).json({ message: "User not found" });
    }

    const user = results[0];
    const match = await bcrypt.compare(password, user.password);

    if (!match) {
      return res.status(401).json({ message: "Wrong password" });
    }

    if (user.role !== "admin" && !user.approved) {
  return res.status(403).json({
    message: "Account waiting admin approval",
  });
}

    res.json({ message: "Login success", user });
  });
});

/* ================= ADMIN APPROVAL ================= */

/* List pending employees */
app.get("/admin/pending-employees", (req, res) => {
  db.query(
    "SELECT id, name, email FROM employees WHERE approved = 0",
    (err, result) => {
      if (err) return res.status(500).json(err);
      res.json(result);
    }
  );
});

/* Approve employee + set hourly rate */
app.put("/admin/approve/:id", (req, res) => {
  const id = req.params.id;
  const { hourly_rate } = req.body;

  const sql = `
    UPDATE employees
    SET approved = 1, hourly_rate = ?
    WHERE id = ?
  `;

  db.query(sql, [hourly_rate, id], (err) => {
    if (err) return res.status(500).json(err);
    res.json({ message: "Employee approved" });
  });
});

/* ================= CLOCK IN ================= */
app.post("/clock-in", (req, res) => {
  const { employee_id } = req.body;

  const sql = `
    INSERT INTO attendance (employee_id, clock_in, date)
    VALUES (?, NOW(), CURDATE())
  `;

  db.query(sql, [employee_id], (err) => {
    if (err) return res.status(500).json(err);
    res.json({ message: "Clock in recorded" });
  });
});

/* ================= CLOCK OUT + PAYROLL ================= */
app.post("/clock-out", (req, res) => {
  const { employee_id } = req.body;

  const updateSql = `
    UPDATE attendance
    SET clock_out = NOW(),
        working_hours = TIMESTAMPDIFF(MINUTE, clock_in, NOW()) / 60
    WHERE employee_id = ?
    AND date = CURDATE()
    AND clock_out IS NULL
  `;

  db.query(updateSql, [employee_id], (err) => {
    if (err) return res.status(500).json(err);

    const selectSql = `
      SELECT working_hours
      FROM attendance
      WHERE employee_id = ?
      AND date = CURDATE()
      ORDER BY id DESC
      LIMIT 1
    `;

    db.query(selectSql, [employee_id], (err, result) => {
      if (err) return res.status(500).json(err);

      const hours = result[0].working_hours;

      const rateSql = `SELECT hourly_rate FROM employees WHERE id = ?`;

      db.query(rateSql, [employee_id], (err, emp) => {
        if (err) return res.status(500).json(err);

        const rate = emp[0].hourly_rate;
        const amount = hours * rate;

        const paySql = `
          INSERT INTO payments (employee_id, date, hours_worked, amount, status)
          VALUES (?, CURDATE(), ?, ?, 'pending')
        `;

        db.query(paySql, [employee_id, hours, amount], (err) => {
          if (err) return res.status(500).json(err);

          res.json({
            message: "Clock out + salary recorded",
            hours,
            amount,
          });
        });
      });
    });
  });
});

/* ================= ADMIN PAYMENTS ================= */
app.get("/admin/payments", (req, res) => {
  const sql = `
    SELECT payments.*, employees.name
    FROM payments
    JOIN employees ON payments.employee_id = employees.id
    ORDER BY date DESC
  `;

  db.query(sql, (err, result) => {
    if (err) return res.status(500).json(err);
    res.json(result);
  });
});

app.put("/admin/pay/:id", (req, res) => {
  const paymentId = req.params.id;

  db.query(
    "UPDATE payments SET status='paid' WHERE id=?",
    [paymentId],
    (err) => {
      if (err) return res.status(500).json(err);
      res.json({ message: "Payment marked as paid" });
    }
  );
});

app.get("/admin/unpaid-total", (req, res) => {
  db.query(
    "SELECT SUM(amount) AS unpaid_total FROM payments WHERE status='pending'",
    (err, result) => {
      if (err) return res.status(500).json(err);
      res.json(result[0]);
    }
  );
});

/* ================= LEAVE SYSTEM ================= */
app.post("/leave", (req, res) => {
  const { employee_id, start_date, end_date, reason } = req.body;

  const sql = `
    INSERT INTO leave_requests
    (employee_id, start_date, end_date, reason, status)
    VALUES (?, ?, ?, ?, 'pending')
  `;

  db.query(sql, [employee_id, start_date, end_date, reason], (err) => {
    if (err) return res.status(500).json(err);
    res.json({ message: "Leave submitted" });
  });
});

app.get("/admin/leave", (req, res) => {
  const sql = `
    SELECT leave_requests.*, employees.name
    FROM leave_requests
    JOIN employees ON leave_requests.employee_id = employees.id
  `;

  db.query(sql, (err, result) => {
    if (err) return res.status(500).json(err);
    res.json(result);
  });
});

app.put("/admin/leave/:id", (req, res) => {
  const { status } = req.body;
  const id = req.params.id;

  db.query(
    "UPDATE leave_requests SET status=? WHERE id=?",
    [status, id],
    (err) => {
      if (err) return res.status(500).json(err);
      res.json({ message: "Leave updated" });
    }
  );
});

/* Employee leave history */
app.get("/employee/:id/leaves", (req, res) => {
  const id = req.params.id;

  db.query(
    "SELECT start_date, end_date, reason, status FROM leave_requests WHERE employee_id=? ORDER BY id DESC",
    [id],
    (err, result) => {
      if (err) return res.status(500).json(err);
      res.json(result);
    }
  );
});

/* ================= START SERVER ================= */
app.listen(5000, () => {
  console.log("Server running on port 5000");
});
