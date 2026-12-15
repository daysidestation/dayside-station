import { useState } from 'react';
import { DaysideAPI } from "../../../../frontend/src/lib/api.mjs";

export default function Calendar(){

    const [data, setData] = useState('Loading...');
    DaysideAPI('/api/v1/home/calendar').then((response) => {
        setData(JSON.stringify(response));
    }
    );

    return <div><h2>
        Calendar
    </h2>
    <div>
        {data}
    </div>
    </div>
}