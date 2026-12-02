// Local preparation only: a typed trip reference does not establish ownership.
export const tripExpenseCategories=Object.freeze(["Accommodation","Breakfast","Lunch","Dinner","Fuel","Parking and tolls","Emergency expenses","Other"]);
export function reviewTripExpense({tripReference,category,date,amount,description}){
 if(typeof tripReference!=="string"||!tripReference.trim()||tripReference.trim().length>100||!tripExpenseCategories.includes(category))return null;
 if(typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)return null;
 if(typeof amount!=="string"||!/^\d{1,12}(\.\d{1,2})?$/.test(amount)||Number(amount)<=0)return null;
 if(typeof description!=="string"||!description.trim()||description.trim().length>2000)return null;
 return {tripReference:tripReference.trim(),category,date,amount,description:description.trim(),persisted:false};
}
