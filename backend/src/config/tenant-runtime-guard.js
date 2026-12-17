"use strict";
async function assertTenantRuntime(client){
 if(process.env.TENANT_ONLY_MODE!=="true")return;
 const {rows:[r]}=await client.query("SELECT current_database() AS database_name,current_user AS effective,session_user AS login,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolinherit,has_schema_privilege(session_user,'public','CREATE') AS schema_create,has_database_privilege(session_user,current_database(),'CREATE') AS database_create,EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname NOT IN ('fleet_master_runtime','fleet_master_operations','fleet_master_operations_read') AND pg_has_role(session_user,p.oid,'MEMBER')) AS unexpected_membership,EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','S','v','m','f') AND pg_has_role(session_user,c.relowner,'MEMBER')) AS owns_data FROM pg_roles WHERE rolname=session_user");
 if(!r||(require("./hosted-acceptance.cjs").acceptanceEnabled()&&r.database_name!=="fleet_master_acceptance")||r.effective!=="fleet_master_runtime"||r.login!==r.effective||r.rolsuper||r.rolbypassrls||r.rolcreaterole||r.rolcreatedb||r.rolreplication||r.rolinherit||r.schema_create||r.database_create||r.unexpected_membership||r.owns_data)throw Error("Independent restricted tenant runtime login required");
}
module.exports={assertTenantRuntime};
