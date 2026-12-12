/** @param {unknown} id @returns {string} */
export function employeeDetailsPath(id) {
 if(typeof id!=="string"||!/^[1-9]\d{0,18}$/.test(id)||BigInt(id)>9223372036854775807n)throw Error("Invalid employee record.");
 return "/employees/"+id;
}
