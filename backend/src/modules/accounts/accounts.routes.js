const express = require("express");
const { registerAccount } = require("./registration.service.js");
const { parseAccountTransition, parseAccountAction, deletableAccountStatusSchema, operationalRoleSchema } = require("./account-contracts.cjs");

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
// Legacy global administrator lifecycle only, never tenant membership authority.
// All status transitions and deletion lock the same target user row.
const accountTransitions = Object.freeze({
  approve: { from: "pending", to: "approved", message: "User approved" },
  reject: { from: "pending", to: "rejected", message: "User rejected" },
  deactivate: { from: "approved", to: "deactivated", message: "User deactivated and active sessions revoked" },
  reactivate: { from: "deactivated", to: "approved", message: "User reactivated" },
});

function transitionAccount(action) {
  const transition = accountTransitions[action];
  return async function (req, res) {
    res.set("Cache-Control", "no-store");
    const fail = (status, code, message) => res.status(status).json({ success: false, code, message });
    const parsed = parseAccountTransition(action, req.body);
    if (!parsed.success) {
      return fail(400, "INVALID_ACCOUNT_TRANSITION", "Provide a valid account transition request");
    }
    const { employeeId, role } = parsed.data;
    let client;
    let discard = false;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query("SET LOCAL statement_timeout = '15s'");
      const target = (await client.query(
        "SELECT id, status, role FROM public.users WHERE employee_id = $1 FOR UPDATE",
        [employeeId]
      )).rows[0];
      let failure;
      if (!target) failure = [404, "ACCOUNT_NOT_FOUND", "Account not found"];
      else if (String(target.id) === String(req.user.userId) || target.role === "admin")
        failure = [403, "PROTECTED_ACCOUNT", "Administrator accounts cannot be changed here"];
      else if (target.status !== transition.from)
        failure = [409, "ACCOUNT_STATUS_CHANGED", "Account status changed or is not eligible for this action"];
      else if (action === "reactivate" && !operationalRoleSchema.safeParse(target.role).success)
        failure = [409, "INVALID_ACCOUNT_ROLE", "Account does not have a valid operational role"];
      if (failure) {
        await client.query("ROLLBACK");
        return fail(...failure);
      }
      const updated = await client.query(
        "UPDATE public.users SET status = $1, role = $2 WHERE id = $3 AND status = $4 RETURNING id",
        [transition.to, action === "approve" ? role : target.role, target.id, transition.from]
      );
      if (updated.rowCount !== 1) throw new Error("Unexpected account transition result");
      if (action === "deactivate") {
        // Global deactivation revokes every session in the same transaction.
        await client.query(
          "UPDATE public.user_sessions SET revoked_at = NOW(), revocation_reason = $1 WHERE user_id = $2 AND revoked_at IS NULL",
          ["account_deactivated", target.id]
        );
      }
      const committed = await client.query("COMMIT");
      if (committed.command !== "COMMIT") throw new Error("Account transition commit not confirmed");
      return res.status(200).json({ success: true, message: transition.message });
    } catch (error) {
      if (client) {
        try { await client.query("ROLLBACK"); }
        catch { discard = true; }
      }
      console.error("Account transition failed", action, error.code || "UNKNOWN");
      return fail(500, "ACCOUNT_TRANSITION_FAILED", "Unable to confirm account operation");
    } finally {
      client?.release(discard);
    }
  };
}
router.patch("/approval", authenticateUser, authorizeAdmin, transitionAccount("approve"));
router.patch("/rejected", authenticateUser, authorizeAdmin, transitionAccount("reject"));

router.patch("/deactivated", authenticateUser, authorizeAdmin, transitionAccount("deactivate"));
router.patch("/reactivate", authenticateUser, authorizeAdmin, transitionAccount("reactivate"));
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

// One statement provides a consistent snapshot of all managed employee accounts.
router.get("/accounts", authenticateUser, authorizeAdmin, async (req,res)=>{
  res.set("Cache-Control","no-store");
  try {
    const {rows}=await pool.query(
      "SELECT firstname,lastname,employee_id,email,gender,role,status FROM public.users WHERE role IS DISTINCT FROM 'admin' ORDER BY employee_id"
    );
    return res.json({success:true,users:rows});
  } catch {
    return res.status(500).json({success:false,message:"Unable to retrieve account records"});
  }
});

router.delete("/accounts", authenticateUser, authorizeAdmin, async (req,res)=>{
  res.set("Cache-Control","no-store");
  const parsed=parseAccountAction("delete",req.body);
  if(!parsed.success){
    return res.status(400).json({success:false,code:"INVALID_DELETE_REQUEST",message:"Confirm employee ID and eligible account status"});
  }
  const {employeeId,expectedStatus}=parsed.data;
  let client;
  let discard=false;
  try{
    client=await pool.connect();
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '15s'");
    const target=(await client.query("SELECT id,role,status FROM public.users WHERE employee_id=$1 FOR UPDATE",[employeeId])).rows[0];
    let result;
    if(!target)result=[404,"ACCOUNT_NOT_FOUND","Account not found"];
    else if(Number(target.id)===Number(req.user.userId)||target.role==="admin")result=[403,"PROTECTED_ACCOUNT","Administrator accounts cannot be deleted here"];
    else if(target.status!==expectedStatus||!deletableAccountStatusSchema.safeParse(target.status).success)result=[409,"ACCOUNT_STATUS_CHANGED","Account status changed or is not eligible for deletion"];
    if(result){
      await client.query("ROLLBACK");
      return res.status(result[0]).json({success:false,code:result[1],message:result[2]});
    }
    // PostgreSQL restrictive foreign keys preserve vehicle, assignment, fuel and membership history.
    // Session records are removed by the existing ON DELETE CASCADE; no business rows are cascaded.
    const deleted=await client.query("DELETE FROM public.users WHERE id=$1 AND status=$2 RETURNING id",[target.id,expectedStatus]);
    if(deleted.rowCount!==1)throw Error("Unexpected deletion result");
    const committed=await client.query("COMMIT");
    if(committed.command!=="COMMIT")throw Error("Account deletion commit not confirmed");
    return res.json({success:true,message:"Account permanently deleted"});
  }catch(error){
    if(client){try{await client.query("ROLLBACK");}catch{discard=true;}}
    if(error.code==="23503")return res.status(409).json({success:false,code:"ACCOUNT_HAS_DEPENDENCIES",message:"Account has protected records. Retain the account instead of deleting it."});
    console.error("Account deletion failed");
    return res.status(500).json({success:false,message:"Unable to delete account"});
  }finally{client?.release(discard);}
});

module.exports = router;
