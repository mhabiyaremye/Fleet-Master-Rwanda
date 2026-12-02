const express = require("express");
const { registerAccount } = require("./registration.service.js");

const pool = require("../../config/database.js");

const { authenticateUser } = require("../../middleware/authentication.js");
const { authorizeAdmin } = require("../../middleware/authorization.js");

const router = express.Router();

router.post("/register", async function (req, res) {
  res.set("Cache-Control", "no-store");
  try {
    const result = await registerAccount(req.body);
    return res.status(result.status).json(result.body);
  } catch {
    console.error("Registration failed: unexpected account error");
    return res.status(500).json({
      success: false,
      code: "REGISTRATION_FAILED",
      message: "Unable to complete registration",
    });
  }
});

router.get(
  "/get-pending-users",
  authenticateUser,
  authorizeAdmin,
  function (req, res) {
    pool
      .query("select *from users where status = $1 ", ["pending"])
      .then(function (result) {
        if (result.rows.length === 0) {
          res.json({
            success: false,
            message: "You have no pending users",
          });
          return;
        }
        let pendingUsers = result.rows.map(function (user) {
          return {
            firstname: user.firstname,
            lastname: user.lastname,
            gender: user.gender,
            employee_id: user.employee_id,
            email: user.email,
            status: user.status,
          };
        });
        res.json({
          success: true,
          users: pendingUsers,
        });
      });
  },
);
/* app.patch("/update-user",function(req,res){
    let employeeId = req.body.employeeId;
    let role = req.body.role;
    let status = req.body.status;
    if(!employeeId){
        res.json({
            success:false,
            message:"Provide employee_id"
        })
        return;
    }
    if(!role){
        res.json({
            success:false,
            message:"Select role"
        })
        return;
    }
    if(!status){
        res.json({
            success:false,
            message:"Status is null"
        })
        return;
    }


    pool.query("select *from users where employee_id= $1",
    [employeeId]
)
.then(function(result){
    if(result.rows.length === 0){
       res.json({
        success:false,
        message:"Employee Id not found"
       })
       return;
    }
    pool.query(`update users set role = $1,status = $2 where employee_id = $3`,
        [role,status,employeeId]
    )
    .then(function(result){
        res.json({
            success:true,
            message:"User priviledges updated"
    })

    })
    .catch(function(error){
        console.log("database error",error);
        res.json({
            success:false,
            message:"Database error"
        })
    })

}).catch(function(error){
    console.log("database error",error)
    res.json({
        success:false,
        message:"database-error"
    })
})
}) */

//the following middleware is for admin's authorization

router.patch("/approval", authenticateUser, authorizeAdmin, function (req, res) {
  let employeeId = req.body.employeeId;
  let role = req.body.role;
  let allowedRoles = ["Driver", "Fleet Manager", "Finance Manager"];

  if (!employeeId) {
    res.json({
      success: false,
      message: "Employee id not found",
    });
    return;
  }
  if (!role) {
    res.json({
      success: false,
      message: "Select a role ",
    });
    return;
  }
  if (!allowedRoles.includes(role)) {
    res.json({
      success: false,
      message: "Select a valid role ",
    });
    return;
  }
  pool
    .query("select *from users where employee_id = $1", [employeeId])
    .then(function (result) {
      if (result.rows.length === 0) {
        res.json({
          success: false,
          message: "User not found",
        });
        return;
      }
      if (result.rows[0].status !== "pending") {
        res.json({
          success: false,
          message: "Status is not pending",
        });
        return;
      }
      pool
        .query(
          `update users set status = $1 ,role = $2 where employee_id = $3`,
          ["approved", role, employeeId],
        )
        .then(function (result) {
          res.json({
            success: true,
            message: "User approved",
          });
        })
        .catch(function (error) {
          console.log("database error", error);
          res.json({
            success: false,
            message: "Database error",
          });
        });
    })
    .catch(function (error) {
      console.log("Database error", error);
      res.json({
        success: false,
        message: "Database error",
      });
    });
});
router.patch("/rejected", authenticateUser, authorizeAdmin, function (req, res) {
  let employeeId = req.body.employeeId;
  if (!employeeId) {
    res.json({
      success: false,
      message: "Provide employeeId",
    });
    return;
  }

  pool
    .query("select *from users where employee_id = $1", [employeeId])
    .then(function (result) {
      if (result.rows.length === 0) {
        res.json({
          success: false,
          message: "User not found ",
        });
        return;
      }
      if (result.rows[0].status !== "pending") {
        res.json({
          success: false,
          message: "User is not pending ",
        });
        return;
      }
      pool
        .query(`update users set status =$1 where employee_id =$2`, [
          "rejected",
          employeeId,
        ])
        .then(function () {
          res.json({
            success: true,
            message: "User rejected",
          });
        })
        .catch(function (error) {
          console.log("Database error", error);
          res.json({
            success: false,
            message: "Database.error",
          });
        });
    })
    .catch(function (error) {
      console.log("Database error", error);
      res.json({
        success: false,
        message: "Database error",
      });
    });
});

router.patch(
  "/deactivated",
  authenticateUser,
  authorizeAdmin,
  async function (req, res) {
    const employeeId = req.body.employeeId;

    if (!employeeId) {
      return res.status(400).json({
        success: false,
        message: "Provide Employee Id",
      });
    }

    let client;

    try {
      client = await pool.connect();

      await client.query("BEGIN");

      // Lock the target user while checking and updating their account.
      const userResult = await client.query(
        `SELECT id, status, role
         FROM users
         WHERE employee_id = $1
         FOR UPDATE`,
        [employeeId],
      );

      if (userResult.rows.length === 0) {
        await client.query("ROLLBACK");

        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      const targetUser = userResult.rows[0];

      // Prevent an administrator from deactivating their own account.
      if (Number(targetUser.id) === Number(req.user.userId)) {
        await client.query("ROLLBACK");

        return res.status(403).json({
          success: false,
          message: "You cannot deactivate your own account",
        });
      }

      // Protect administrator accounts from this operation.
      if (targetUser.role === "admin") {
        await client.query("ROLLBACK");

        return res.status(403).json({
          success: false,
          message: "Administrator accounts cannot be deactivated here",
        });
      }

      if (targetUser.status !== "approved") {
        await client.query("ROLLBACK");

        return res.status(409).json({
          success: false,
          message: "User is not approved",
        });
      }

      // Deactivate the account.
      await client.query(
        `UPDATE users
         SET status = $1
         WHERE id = $2`,
        ["deactivated", targetUser.id],
      );

      // Revoke every session that has not already been revoked.
      await client.query(
        `UPDATE public.user_sessions
         SET revoked_at = NOW(),
             revocation_reason = $1
         WHERE user_id = $2
         AND revoked_at IS NULL`,
        ["account_deactivated", targetUser.id],
      );

      await client.query("COMMIT");

      return res.status(200).json({
        success: true,
        message: "User deactivated and active sessions revoked",
      });
    } catch (error) {
      if (client) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          console.error("Deactivation rollback failed:", rollbackError);
        }
      }

      console.error("Account deactivation failed:", error.message);

      return res.status(500).json({
        success: false,
        message: "Unable to deactivate user",
      });
    } finally {
      if (client) {
        client.release();
      }
    }
  },
);

router.patch("/reactivate", authenticateUser, authorizeAdmin, function (req, res) {
  let employeeId = req.body.employeeId;
  if (!employeeId) {
    res.json({
      success: false,
      message: "Provide employeeId",
    });
    return;
  }
  pool
    .query("select *from users where employee_id = $1 and status = $2", [
      employeeId,
      "deactivated",
    ])
    .then(function (result) {
      if (result.rows.length === 0) {
        res.json({
          success: false,
          message: "User not found",
        });
        return;
      }
      pool
        .query(`update users set status = $1 where employee_id =$2`, [
          "approved",
          employeeId,
        ])
        .then(function () {
          res.json({
            success: true,
            message: "User reactivated",
          });
        })
        .catch(function (error) {
          console.log("Database error", error);
          res.json({
            success: false,
            message: "Database error",
          });
        });
    })
    .catch(function (error) {
      console.log("Database error", error);
      res.json({
        success: false,
        message: "Database error",
      });
    });
});
router.get(
  "/get-all-users",
  authenticateUser,
  authorizeAdmin,
  function (req, res) {
    pool
      .query("select *from users where status =$1 and role != $2  ", [
        "approved",
        "admin",
      ])
      .then(function (result) {
        if (result.rows.length === 0) {
          res.json({
            success: false,
            message: "No users found",
          });
          return;
        }
        res.json({
          success: true,
          users: result.rows.map(function (user) {
            return {
              firstname: user.firstname,
              lastname: user.lastname,
              employee_id: user.employee_id,
              email: user.email,
              gender: user.gender,
              role: user.role,
              status: user.status,
            };
          }),
        });
      })
      .catch(function (error) {
        console.log("Database error", error);
        res.json({
          success: false,
          message: "Database error",
        });
      });
  },
);
router.get(
  "/get-deactivated-users",
  authenticateUser,
  authorizeAdmin,
  function (req, res) {
    pool
      .query("select *from users where status = $1 and role != $2", [
        "deactivated",
        "admin",
      ])
      .then(function (result) {
        res.json({
          success: true,
          users: result.rows.map(function (user) {
            return {
              firstname: user.firstname,
              lastname: user.lastname,
              employee_id: user.employee_id,
              email: user.email,
              gender: user.gender,
              role: user.role,
              status: user.status,
            };
          }),
        });
      })
      .catch(function (error) {
        console.log("Database error", error);
        res.json({
          success: false,
          message: "Database error",
        });
      });
  },
);


router.get("/get-rejected-users", authenticateUser, authorizeAdmin, async (req,res)=>{
  res.set("Cache-Control","no-store");
  try {
    const result=await pool.query("SELECT firstname,lastname,employee_id,email,gender,role,status FROM public.users WHERE status='rejected' AND role IS DISTINCT FROM 'admin' ORDER BY employee_id");
    return res.json({success:true,users:result.rows});
  } catch {
    return res.status(500).json({success:false,message:"Unable to retrieve rejected accounts"});
  }
});

router.delete("/accounts", authenticateUser, authorizeAdmin, async (req,res)=>{
  res.set("Cache-Control","no-store");
  const {employeeId,confirmation,expectedStatus}=req.body||{};
  if(typeof employeeId!=="string"||!employeeId.trim()||employeeId.length>128||confirmation!==employeeId||!["pending","rejected","deactivated"].includes(expectedStatus)){
    return res.status(400).json({success:false,code:"INVALID_DELETE_REQUEST",message:"Confirm employee ID and eligible account status"});
  }
  let client;
  try{
    client=await pool.connect();
    await client.query("BEGIN");
    const target=(await client.query("SELECT id,role,status FROM public.users WHERE employee_id=$1 FOR UPDATE",[employeeId])).rows[0];
    let result;
    if(!target)result=[404,"ACCOUNT_NOT_FOUND","Account not found"];
    else if(Number(target.id)===Number(req.user.userId)||target.role==="admin")result=[403,"PROTECTED_ACCOUNT","Administrator accounts cannot be deleted here"];
    else if(target.status!==expectedStatus||!["pending","rejected","deactivated"].includes(target.status))result=[409,"ACCOUNT_STATUS_CHANGED","Account status changed or is not eligible for deletion"];
    if(result){
      await client.query("ROLLBACK");
      return res.status(result[0]).json({success:false,code:result[1],message:result[2]});
    }
    // PostgreSQL restrictive foreign keys preserve vehicle, assignment, fuel and membership history.
    // Session records are removed by the existing ON DELETE CASCADE; no business rows are cascaded.
    const deleted=await client.query("DELETE FROM public.users WHERE id=$1 AND status=$2 RETURNING id",[target.id,expectedStatus]);
    if(deleted.rowCount!==1)throw Error("Unexpected deletion result");
    await client.query("COMMIT");
    return res.json({success:true,message:"Account permanently deleted"});
  }catch(error){
    if(client)await client.query("ROLLBACK").catch(()=>{});
    if(error.code==="23503")return res.status(409).json({success:false,code:"ACCOUNT_HAS_DEPENDENCIES",message:"Account has protected records. Retain the account instead of deleting it."});
    console.error("Account deletion failed");
    return res.status(500).json({success:false,message:"Unable to delete account"});
  }finally{client?.release();}
});

module.exports = router;
